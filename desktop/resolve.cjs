/*
 * XCoder desktop — resolveLocalFileSystemURL shim (renderer side).
 *
 * Root cause of the v1.8.5x Windows boot crash ("XCoder failed to start:
 * storage is unavailable ... File encoding error [{code:5}]"):
 *
 *   cordova-plugin-file's www layer sanity-checks every URI and rejects any
 *   whose `split(':')` yields more than two parts with ENCODING_ERR (code 5)
 *   BEFORE the exec bridge is ever reached. Windows drive URLs produced by
 *   requestAllPaths ("file:///C:/Users/...") carry that second colon, so on
 *   Windows PCs EVERY storage call — settings.json, plugins, snippets, cache
 *   — failed client-side with "File encoding error" and the boot died on the
 *   splash screen. Linux/macOS file:// URLs keep a single colon, which is why
 *   the desktop build only ever worked on those machines.
 *
 * This resolver routes the URI forms the desktop File service understands
 * (file:// with any colon count, cdvfile://localhost/<fs>/, plain Windows
 * and POSIX paths) straight to the "File → resolveLocalFileSystemURI" exec
 * action, bypassing the vendored sanity check, and delegates everything else
 * to the vendored implementation so its behavior is preserved.
 *
 * Pure and dependency-injected so it is unit-testable (see
 * tests/unit/desktopFileResolver.test.js).
 */
"use strict";

const ENCODING_ERR = 5;
const NOT_FOUND_ERR = 1;

/**
 * URIs the desktop File service understands directly. `file://` may carry any
 * number of colons (Windows drive letters add one); `cdvfile://localhost/…`,
 * plain Windows paths ("C:\…", "/C:/…"), UNC paths ("//server/share") and
 * POSIX absolute paths are accepted by services.toRealPath as well.
 */
const DESKTOP_URI_PATTERN =
	/^(?:file:\/\/\/?|cdvfile:\/\/localhost\/|[A-Za-z]:[\\/]|\/)/i;

/**
 * Whether the given URI must bypass cordova-plugin-file's client-side
 * ENCODING_ERR sanity check and go straight to the desktop File service.
 * @param {string} uri
 * @returns {boolean}
 */
function shouldBypassVendoredCheck(uri) {
	return (
		typeof uri === "string" && uri.length > 0 && DESKTOP_URI_PATTERN.test(uri)
	);
}

/**
 * Builds the desktop resolveLocalFileSystemURL implementation.
 * @param {object} deps
 * @param {Function} deps.exec cordova.exec bridge
 * @param {Function} deps.FileSystem vendored FileSystem constructor
 * @param {Function} deps.DirectoryEntry vendored DirectoryEntry constructor
 * @param {Function} deps.FileEntry vendored FileEntry constructor
 * @param {Function} deps.FileError vendored FileError constructor
 * @param {Function} deps.vendoredResolve the vendored plugin implementation
 * @returns {(uri: string, success?: Function, error?: Function) => void}
 */
function createDesktopResolver(deps) {
	const {
		exec,
		FileSystem,
		DirectoryEntry,
		FileEntry,
		FileError,
		vendoredResolve,
	} = deps;

	return function desktopResolve(uri, successCallback, errorCallback) {
		// Unknown schemes (content://, ftp://, …) keep the vendored behavior.
		if (!shouldBypassVendoredCheck(uri)) {
			return vendoredResolve(uri, successCallback, errorCallback);
		}

		const fail = (code) => {
			if (errorCallback) {
				errorCallback(
					new FileError(
						typeof code === "number" ? code : ENCODING_ERR,
					),
				);
			}
		};

		exec(
			(entry) => {
				if (!entry) return fail(NOT_FOUND_ERR);
				try {
					const fsName =
						entry.filesystemName ||
						(entry.filesystem && entry.filesystem.name) ||
						(entry.isDirectory ? "persistent" : "temporary");
					const EntryClass = entry.isDirectory ? DirectoryEntry : FileEntry;
					// The stock fileSystems.getFs answers null on desktop (same
					// fallback the vendored success path uses: "should happen only
					// on platforms that haven't implemented requestAllFileSystems").
					if (successCallback) {
						successCallback(
							new EntryClass(
								entry.name,
								entry.fullPath,
								new FileSystem(fsName, { name: "", fullPath: "/" }),
								entry.nativeURL,
							),
						);
					}
				} catch {
					fail(ENCODING_ERR);
				}
			},
			(code) => fail(typeof code === "number" ? code : ENCODING_ERR),
			"File",
			"resolveLocalFileSystemURI",
			[uri],
		);
	};
}

module.exports = { createDesktopResolver, shouldBypassVendoredCheck, DESKTOP_URI_PATTERN };
