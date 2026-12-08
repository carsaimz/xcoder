/**
 * Desktop (Electron) resolveLocalFileSystemURL shim + File service URL
 * helpers.
 *
 * Regression: cordova-plugin-file's www layer rejects any URI whose
 * `split(':')` yields more than two parts with ENCODING_ERR (code 5) before
 * the exec bridge runs. Windows drive URLs from requestAllPaths
 * ("file:///C:/Users/…") carry that second colon, so every storage call on
 * Windows PCs failed with "File encoding error" and the app died on the
 * splash screen ("storage is unavailable"). The desktop resolver bypasses
 * that check for the URI forms services.toRealPath understands.
 */
import { describe, expect, it, vi } from "vitest";

import {
	createDesktopResolver,
	shouldBypassVendoredCheck,
} from "../../desktop/resolve.cjs";
import services from "../../desktop/services.cjs";

const { setPaths, toRealPath, fsNameFor } = services;

/** Fake vendored constructors mirroring cordova-plugin-file's www layer. */
function makeVendored() {
	class FileSystem {
		constructor(name, root) {
			this.name = name;
			this.root = root;
		}
		__format__(fullPath) {
			return `cdvfile://localhost/${this.name}${fullPath || "/"}`;
		}
	}
	class Entry {
		constructor(name, fullPath, filesystem, nativeURL) {
			this.name = name;
			this.fullPath = fullPath;
			this.filesystem = filesystem;
			this.nativeURL = nativeURL;
		}
	}
	class DirectoryEntry extends Entry {
		isDirectory = true;
		isFile = false;
	}
	class FileEntry extends Entry {
		isDirectory = false;
		isFile = true;
	}
	class FileError {
		constructor(code) {
			this.code = code;
		}
	}
	FileError.ENCODING_ERR = 5;
	return { FileSystem, DirectoryEntry, FileEntry, FileError };
}

function makeResolver(execImpl, vendoredImpl) {
	const { FileSystem, DirectoryEntry, FileEntry, FileError } = makeVendored();
	return createDesktopResolver({
		exec: execImpl,
		FileSystem,
		DirectoryEntry,
		FileEntry,
		FileError,
		vendoredResolve: vendoredImpl,
	});
}

describe("shouldBypassVendoredCheck", () => {
	it("bypasses Windows drive file:// URLs that the vendored check rejects", () => {
		// The exact URL shape requestAllPaths produces on Windows:
		const uri = "file:///C:/Users/u/AppData/Roaming/XCoder/files/";
		// Documents the bug: the vendored sanity check (split(':').length > 2)
		// rejected this client-side with ENCODING_ERR (code 5).
		expect(uri.split(":").length).toBeGreaterThan(2);
		expect(shouldBypassVendoredCheck(uri)).toBe(true);
	});

	it("bypasses every URI form services.toRealPath understands", () => {
		expect(shouldBypassVendoredCheck("file:///home/z/files/")).toBe(true);
		expect(
			shouldBypassVendoredCheck("cdvfile://localhost/files/settings.json"),
		).toBe(true);
		expect(shouldBypassVendoredCheck("C:\\Users\\u\\files")).toBe(true);
		expect(shouldBypassVendoredCheck("C:/Users/u/files")).toBe(true);
		expect(shouldBypassVendoredCheck("/C:/Users/u/files")).toBe(true);
		expect(shouldBypassVendoredCheck("/home/z/settings.json")).toBe(true);
		expect(shouldBypassVendoredCheck("//server/share/file.txt")).toBe(true);
	});

	it("keeps the vendored implementation for foreign schemes", () => {
		expect(shouldBypassVendoredCheck("content://com.android.providers/x")).toBe(
			false,
		);
		expect(shouldBypassVendoredCheck("ftp://host/file")).toBe(false);
		expect(shouldBypassVendoredCheck("http://host/file")).toBe(false);
	});

	it("rejects empty or non-string URIs", () => {
		expect(shouldBypassVendoredCheck("")).toBe(false);
		expect(shouldBypassVendoredCheck(null)).toBe(false);
		expect(shouldBypassVendoredCheck(undefined)).toBe(false);
	});
});

describe("createDesktopResolver", () => {
	it("routes file:// URLs straight to the File service and builds an entry", () => {
		const exec = vi.fn();
		const vendored = vi.fn();
		const resolve = makeResolver(exec, vendored);
		const onSuccess = vi.fn();
		const entry = {
			isDirectory: false,
			isFile: true,
			name: "settings.json",
			fullPath: "/settings.json",
			nativeURL: "file:///C:/Users/u/AppData/Roaming/XCoder/files/settings.json",
			filesystemName: "files",
		};
		exec.mockImplementation((_s, _f, _svc, _action, _args) => {
			const [success] = exec.mock.calls[0];
			success(entry);
		});

		resolve(
			"file:///C:/Users/u/AppData/Roaming/XCoder/files/settings.json",
			onSuccess,
		);

		expect(vendored).not.toHaveBeenCalled();
		expect(exec).toHaveBeenCalledWith(
			expect.any(Function),
			expect.any(Function),
			"File",
			"resolveLocalFileSystemURI",
			["file:///C:/Users/u/AppData/Roaming/XCoder/files/settings.json"],
		);
		expect(onSuccess).toHaveBeenCalledTimes(1);
		const result = onSuccess.mock.calls[0][0];
		expect(result.name).toBe("settings.json");
		expect(result.fullPath).toBe("/settings.json");
		expect(result.nativeURL).toBe(entry.nativeURL);
		expect(result.isFile).toBe(true);
		expect(result.filesystem.name).toBe("files");
	});

	it("builds a DirectoryEntry for directories", () => {
		const exec = vi.fn((_s, _f, _svc, _action, _args) => {
			exec.mock.calls[0][0]({
				isDirectory: true,
				isFile: false,
				name: "files",
				fullPath: "/",
				nativeURL: "file:///C:/Users/u/AppData/Roaming/XCoder/files/",
				filesystemName: "files",
			});
		});
		const onSuccess = vi.fn();
		makeResolver(exec, vi.fn())("file:///C:/Users/u/AppData/Roaming/XCoder/files/", onSuccess);
		const result = onSuccess.mock.calls[0][0];
		expect(result.isDirectory).toBe(true);
		expect(result.filesystem.name).toBe("files");
	});

	it("falls back to the persistent filesystem when no name is provided", () => {
		const exec = vi.fn((_s, _f, _svc, _action, _args) => {
			exec.mock.calls[0][0]({
				isDirectory: false,
				name: "a.txt",
				fullPath: "/a.txt",
				nativeURL: "file:///tmp/a.txt",
			});
		});
		const onSuccess = vi.fn();
		makeResolver(exec, vi.fn())("file:///tmp/a.txt", onSuccess);
		expect(onSuccess.mock.calls[0][0].filesystem.name).toBe("temporary");
	});

	it("maps exec failures to numeric FileError codes", () => {
		const onError = vi.fn();
		const exec = vi.fn((_s, fail) => fail(1));
		makeResolver(exec, vi.fn())("file:///C:/missing.txt", undefined, onError);
		expect(onError.mock.calls[0][0].code).toBe(1);
	});

	it("maps non-numeric exec failures to ENCODING_ERR (5)", () => {
		const onError = vi.fn();
		const exec = vi.fn((_s, fail) => fail(new Error("boom")));
		makeResolver(exec, vi.fn())("file:///C:/x", undefined, onError);
		expect(onError.mock.calls[0][0].code).toBe(5);
	});

	it("fails with NOT_FOUND when the service returns no entry", () => {
		const onError = vi.fn();
		const exec = vi.fn((_s, _f) => {
			exec.mock.calls[0][0](null);
		});
		makeResolver(exec, vi.fn())("file:///C:/gone.txt", vi.fn(), onError);
		expect(onError.mock.calls[0][0].code).toBe(1);
	});

	it("delegates foreign schemes to the vendored implementation", () => {
		const exec = vi.fn();
		const vendored = vi.fn();
		makeResolver(exec, vendored)("content://com.android.providers/x");
		expect(vendored).toHaveBeenCalledTimes(1);
		expect(exec).not.toHaveBeenCalled();
	});
});

describe("services.toRealPath / fsNameFor (desktop File service)", () => {
	setPaths({
		home: "/home/z",
		files: "/home/z/.local/share/XCoder/files",
		cache: "/home/z/.cache/XCoder",
		documents: "/home/z/Documents",
		appDir: "/opt/XCoder/resources/app/desktop",
	});

	it("resolves Linux file:// URLs to real paths", () => {
		expect(
			toRealPath("file:///home/z/.local/share/XCoder/files/settings.json"),
		).toBe("/home/z/.local/share/XCoder/files/settings.json");
	});

	it("resolves cdvfile:// roots to the configured directories", () => {
		expect(toRealPath("cdvfile://localhost/files/settings.json")).toBe(
			"/home/z/.local/share/XCoder/files/settings.json",
		);
		expect(toRealPath("cdvfile://localhost/cache/tmp.log")).toBe(
			"/home/z/.cache/XCoder/tmp.log",
		);
	});

	it("maps the new app root to the bundled resources directory", () => {
		expect(toRealPath("cdvfile://localhost/app/www/build/boot.js")).toBe(
			"/opt/XCoder/resources/app/desktop/app/www/build/boot.js",
		);
	});

	it("names filesystems by the matching root, app root last", () => {
		expect(fsNameFor("/home/z/.local/share/XCoder/files/a.json")).toBe("files");
		expect(fsNameFor("/home/z/whatever.txt")).toBe("sdcard");
		expect(fsNameFor("/opt/XCoder/resources/app/desktop/app/www")).toBe("app");
	});

	it("throws the FileError contract for unusable URLs", () => {
		expect(() => toRealPath("")).toThrow();
		try {
			toRealPath("");
		} catch (error) {
			expect(error.fileErrorCode).toBe(5);
		}
	});
});
