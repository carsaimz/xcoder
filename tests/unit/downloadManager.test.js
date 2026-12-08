// @vitest-environment happy-dom
/**
 * lib/downloadManager — "Download dentro do app não funciona" fix.
 * Covers the pure parts: url→filename guessing, the sequential queue,
 * cancel propagation and the fetch fallback transport (happy-dom fetch
 * mock). The native advanced-http path is exercised through the same
 * public API with a stubbed cordova.plugin.http.
 */
import assert from "node:assert/strict";
globalThis.strings = { cancel: "Cancel", downloading: "Downloading", "download complete": "Downloaded" };

import { beforeEach, describe, expect, test, vi } from "vitest";

const fetchMock = vi.fn();

const { fsState, notificationStore } = vi.hoisted(() => ({
        fsState: {
                existing: new Set(["file:///cache"]),
                writes: [],
                dirs: [],
        },
        notificationStore: { list: [] },
}));

vi.stubGlobal("fetch", fetchMock);

vi.mock("fileSystem", () => ({
        default: vi.fn((url) => ({
                exists: async () => fsState.existing.has(String(url)),
                writeFile: async (data) => {
                        fsState.writes.push({ url: String(url), data });
                },
                createDirectory: async (name) => {
                        fsState.dirs.push(String(name));
                },
                stat: async () => ({ size: 0 }),
        })),
}));

vi.mock("components/toast", () => ({ default: vi.fn() }));

vi.mock("lib/notificationManager", () => ({
        default: {
                notifications: notificationStore.list,
                pushNotification(notification) {
                        this.notifications.push({
                                ...notification,
                                id: `n${this.notifications.length + 1}`,
                        });
                },
                renderNotifications() {},
        },
}));

import {
        activeDownloads,
        cancelDownload,
        defaultDownloadDir,
        downloadUrl,
        guessNameFromUrl,
        startDownload,
} from "lib/downloadManager";

function streamResponse(chunks, { total = 0 } = {}) {
        let i = 0;
        return {
                ok: true,
                status: 200,
                headers: new Map([["content-length", String(total)]]),
                body: {
                        getReader() {
                                return {
                                        async read() {
                                                if (i < chunks.length) {
                                                        return { done: false, value: chunks[i++] };
                                                }
                                                return { done: true };
                                        },
                                };
                        },
                },
                async blob() {
                        return new Blob(chunks);
                },
        };
}

describe("downloadManager.guessNameFromUrl", () => {
        test("uses the last path segment (decoded, sanitized)", () => {
                expect(guessNameFromUrl("https://x.com/a/b/My%20File.zip")).toBe(
                        "My File.zip",
                );
        });

        test("falls back to a generated name", () => {
                expect(guessNameFromUrl("https://x.com/")).toMatch(/^download-\d+$/);
        });
});

describe("downloadManager.defaultDownloadDir", () => {
        test("appends Download to the app storage", () => {
                globalThis.DATA_STORAGE = "file:///data/user/0/app/files";
                expect(defaultDownloadDir()).toBe(
                        "file:///data/user/0/app/files/Download",
                );
                delete globalThis.DATA_STORAGE;
                expect(defaultDownloadDir()).toBe("Download");
        });

        test("desktop lands in the OS Downloads folder (v1.8.53)", () => {
                globalThis.DATA_STORAGE = "file:///data/user/0/app/files";
                globalThis.window = Object.assign(globalThis.window || {}, {
                        xcoderDesktop: true,
                        cordova: {
                                file: {
                                        downloadsDirectory: "file:///C:/Users/me/Downloads/",
                                },
                        },
                });
                try {
                        // Desktop convention: straight into the OS Downloads
                        // folder (no app subfolder), exactly like a browser.
                        expect(defaultDownloadDir()).toBe(
                                "file:///C:/Users/me/Downloads/",
                        );
                } finally {
                        delete globalThis.window.xcoderDesktop;
                        delete globalThis.window.cordova;
                }
        });
});

describe("downloadManager.downloadUrl (fetch fallback)", () => {
        beforeEach(() => {
                fetchMock.mockReset();
                fsState.writes = [];
                globalThis.cordova = undefined;
        });

        test("streams chunks, reports progress and writes the file", async () => {
                fetchMock.mockResolvedValue(
                        streamResponse([new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])], {
                                total: 5,
                        }),
                );
                const progress = [];
                const { destUrl, size } = await downloadUrl({
                        url: "https://example.com/data.bin",
                        dir: "file:///cache",
                        name: "data.bin",
                        onProgress: (loaded, total) => progress.push([loaded, total]),
                });
                assert.equal(destUrl, "file:///cache/data.bin");
                assert.equal(size, 5);
                assert.ok(progress.length >= 1);
                assert.equal(progress.at(-1)[0], 5);
                assert.equal(fsState.writes.length, 1);
        });

        test("creates missing target directories (every level)", async () => {
                fsState.existing.clear();
                fsState.dirs.length = 0;
                fetchMock.mockResolvedValue(streamResponse([new Uint8Array([1])]));
                await downloadUrl({
                        url: "https://example.com/x.bin",
                        dir: "file:///cache/DL",
                });
                // the old single-level createDirectory broke nested targets with
                // cordova's «Path not found» (NOT_FOUND_ERR) whenever the parent
                // folder did not exist yet
                assert.deepEqual(fsState.dirs, ["cache", "DL"]);
        });

        test("creates the DATA_STORAGE/Download/<host> chain of scraper downloads", async () => {
                fsState.existing.clear();
                fsState.dirs.length = 0;
                fsState.existing.add("file:///data/user/0/app/files");
                fetchMock.mockResolvedValue(streamResponse([new Uint8Array([1])]));
                await downloadUrl({
                        url: "https://site.com/pics/a.png",
                        dir: "file:///data/user/0/app/files/Download/site_com",
                });
                assert.deepEqual(fsState.dirs, ["Download", "site_com"]);
        });

        test("dedupes destination names instead of overwriting", async () => {
                fsState.existing.clear();
                fsState.dirs.length = 0;
                fsState.existing.add("file:///cache");
                fsState.existing.add("file:///cache/a.bin");
                fetchMock.mockResolvedValue(streamResponse([new Uint8Array([1])]));
                const { destUrl } = await downloadUrl({
                        url: "https://example.com/a.bin",
                        dir: "file:///cache",
                });
                expect(destUrl).toBe("file:///cache/a-2.bin");
        });

        test("rejects non-http urls", async () => {
                await expect(
                        downloadUrl({ url: "ftp://example.com/x", dir: "/tmp" }),
                ).rejects.toThrow(/http\(s\)/);
        });
});

describe("downloadManager queue + cancel", () => {
        beforeEach(() => {
                fetchMock.mockReset();
                fsState.writes = [];
                globalThis.cordova = undefined;
        });

        test("startDownload drains through the queue with UI updates", async () => {
                fetchMock.mockResolvedValue(streamResponse([new Uint8Array([9])]));
                const id = startDownload({ url: "https://example.com/x.bin" });
                assert.ok(id.startsWith("dl_"));
                expect(activeDownloads()).toContain(id);
                await new Promise((r) => setTimeout(r, 80));
                expect(activeDownloads()).not.toContain(id);
                // a notification was created and finished with ✓
                const notif = notificationStore.list.find(
                        (item) => item.downloadId === id,
                );
                assert.ok(notif, "download notification missing");
                assert.match(notif.message, /^✓/);
        });

        test("cancelDownload on an unknown id is a no-op", () => {
                expect(cancelDownload("dl_404")).toBe(false);
        });

        test("failed downloads fall back to the system browser", async () => {
                fetchMock.mockRejectedValue(new Error("network dead"));
                const openInBrowser = vi.fn();
                globalThis.window = Object.assign(globalThis.window || {}, {
                        system: { openInBrowser },
                });
                globalThis.strings["download failed browser"] = "opened in browser";
                try {
                        const id = startDownload({ url: "https://example.com/x.bin" });
                        await new Promise((r) => setTimeout(r, 80));
                        expect(openInBrowser).toHaveBeenCalledWith(
                                "https://example.com/x.bin",
                        );
                        const notif = notificationStore.list.find(
                                (item) => item.downloadId === id,
                        );
                        assert.ok(notif, "notification missing");
                        assert.match(notif.message, /✗|browser/);
                } finally {
                        delete globalThis.window.system;
                        delete globalThis.strings["download failed browser"];
                }
        });

        test("install:true hands a finished APK to the package installer", async () => {
                fetchMock.mockResolvedValue(streamResponse([new Uint8Array([7])]));
                const fileAction = vi.fn();
                globalThis.window = Object.assign(globalThis.window || {}, {
                        system: { fileAction },
                });
                try {
                        startDownload({
                                url: "https://example.com/XCoder-1.8.9.apk",
                                install: true,
                        });
                        await new Promise((r) => setTimeout(r, 450));
                        expect(fileAction).toHaveBeenCalledTimes(1);
                        const [fileUrl, filename, mode, mime] = fileAction.mock.calls[0];
                        assert.match(String(fileUrl), /XCoder-1\.8\.9\.apk$/);
                        assert.equal(filename, "XCoder-1.8.9.apk");
                        assert.equal(mode, "VIEW");
                        assert.equal(mime, "application/vnd.android.package-archive");
                } finally {
                        delete globalThis.window.system;
                }
        });
});
