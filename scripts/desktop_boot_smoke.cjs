/**
 * Desktop boot smoke test — runs in CI (desktop.yml) before the installers
 * are packaged, so a storage-boot regression like the v1.8.53 Windows crash
 * ("storage is unavailable … File encoding error [{code:5}]") can never ship.
 *
 * It runs the REAL preload.cjs boot sequence inside a fake Electron renderer
 * (fake ipcRenderer bridged to services.dispatch exactly like main.cjs does),
 * with the real vendored cordova-plugin-file JS, and then exercises the
 * storage calls the app performs during boot:
 *
 *   requestAllPaths → cordova.file.* (file:// URLs)
 *   resolveLocalFileSystemURL(dataDirectory) → DirectoryEntry
 *   resolveLocalFileSystemURL(settings.json) → FileEntry → read via nativeURL
 *   stat flow used by resolveStorageDir
 *   foreign schemes (content://) keep failing through the vendored path
 *
 * POSIX paths are exercised here; the Windows drive-URL contract
 * (file:///C:/… bypassing the vendored split(':') sanity check) is covered by
 * tests/unit/desktopFileResolver.test.js in the main test suite.
 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const Module = require("node:module");

const repoRoot = path.join(__dirname, "..");

// --- fake electron: bridge ipcRenderer.send("xcoder:exec") to services -----
const ipcListeners = new Map(); // channel -> [handlers]
const fakeElectron = {
        ipcRenderer: {
                on(channel, handler) {
                        if (!ipcListeners.has(channel)) ipcListeners.set(channel, []);
                        ipcListeners.get(channel).push(handler);
                },
                send(channel, payload) {
                        if (channel === "xcoder:exec") {
                                const { callId, service, action, args } = payload;
                                const emit = (message) => {
                                        for (const handler of ipcListeners.get("xcoder:exec:event") || []) {
                                                handler(null, { callId, ...message });
                                        }
                                };
                                // services is required below — the closure resolves at call time.
                                const services = require(path.join(repoRoot, "desktop", "services.cjs"));
                                Promise.resolve()
                                        .then(() =>
                                                services.dispatch(
                                                        { service, action, args: args || [], callId },
                                                        () => {},
                                                ),
                                        )
                                        .then((result) => {
                                                if (result !== services.NO_FINAL) emit({ done: true, result });
                                        })
                                        .catch((error) => emit(services.execErrorPayload(error)));
                        }
                },
                sendSync: () => ({}),
                invoke: async () => ({}),
        },
};
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
        if (request === "electron") return "fake-electron";
        return realResolve.call(this, request, ...rest);
};
require.cache["fake-electron"] = {
        id: "fake-electron",
        filename: "fake-electron",
        loaded: true,
        exports: fakeElectron,
};

// --- minimal renderer globals ----------------------------------------------
// window === globalThis so `window.cordova = …` (done inside preload boot)
// also creates the bare `cordova` global the vendored plugin code reads.
global.window = globalThis;
Object.defineProperty(globalThis, "navigator", {
        value: { app: {}, userAgent: "node" },
        configurable: true,
});
global.document = {
        addEventListener: () => {},
        dispatchEvent: () => true,
        createElement: () => ({ style: {} }),
};
global.ipcRenderer = fakeElectron.ipcRenderer;

// --- services backend pointed at a temp "installation" ----------------------
const services = require(path.join(repoRoot, "desktop", "services.cjs"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "xcoder-desktop-smoke-"));
services.setPaths({
        userData: path.join(tmp, "userData"),
        files: path.join(tmp, "userData", "files"),
        cache: path.join(tmp, "userData", "cache"),
        home: tmp,
        documents: path.join(tmp, "Documents"),
        appDir: path.join(repoRoot, "desktop"),
        version: "smoke",
});
fs.mkdirSync(path.join(tmp, "userData", "files"), { recursive: true });
fs.mkdirSync(path.join(tmp, "userData", "cache"), { recursive: true });
fs.writeFileSync(
        path.join(tmp, "userData", "files", "settings.json"),
        '{"lang":"en"}',
);

// --- run the real preload boot ---------------------------------------------
require(path.join(repoRoot, "desktop", "preload.cjs"));

let failed = false;
const assert = (condition, message) => {
        if (!condition) {
                console.error("SMOKE FAIL:", message);
                failed = true;
        } else {
                console.log("SMOKE ok:", message);
        }
};

(async () => {
        process.on("unhandledRejection", (reason) => {
                console.error("SMOKE unhandledRejection:", reason);
                failed = true;
        });

        assert(
                typeof window.resolveLocalFileSystemURL === "function",
                "window.resolveLocalFileSystemURL installed by preload",
        );

        const paths = await new Promise((resolve, reject) =>
                services
                        .dispatch(
                                { service: "File", action: "requestAllPaths", args: [], callId: "smoke" },
                                () => {},
                        )
                        .then(resolve, reject),
        );
        assert(
                paths.dataDirectory.startsWith("file:///"),
                `dataDirectory is a file:// URL (${paths.dataDirectory})`,
        );
        assert(
                paths.applicationDirectory.endsWith("/app/"),
                `applicationDirectory is the parent of www/ (${paths.applicationDirectory})`,
        );

        const entry = await new Promise((resolve, reject) =>
                window.resolveLocalFileSystemURL(paths.dataDirectory, resolve, reject),
        );
        assert(
                entry && entry.isDirectory === true,
                `dataDirectory resolves to a DirectoryEntry (${entry.name})`,
        );

        const settingsEntry = await new Promise((resolve, reject) =>
                window.resolveLocalFileSystemURL(
                        paths.dataDirectory + "settings.json",
                        resolve,
                        reject,
                ),
        );
        assert(
                settingsEntry && settingsEntry.isFile === true,
                "settings.json resolves to a FileEntry",
        );
        // The app XHRs the nativeURL (Electron allows file:// reads); here the
        // equivalent read goes through fileURLToPath, which decodes percent
        // escapes and drive letters correctly on Windows and POSIX.
        const native = require("node:url").fileURLToPath(settingsEntry.nativeURL);
        assert(
                fs.readFileSync(native, "utf8") === '{"lang":"en"}',
                "settings.json readable through the resolved nativeURL",
        );

        const stat = await new Promise((resolve, reject) =>
                services
                        .dispatch(
                                {
                                        service: "File",
                                        action: "resolveLocalFileSystemURI",
                                        args: [paths.dataDirectory],
                                        callId: "smoke",
                                },
                                () => {},
                        )
                        .then(resolve, reject),
        );
        assert(
                stat && stat.fullPath === "/",
                "resolveLocalFileSystemURI stats the files root",
        );

        const contentResult = await new Promise((resolve) => {
                window.resolveLocalFileSystemURL(
                        "content://com.example/x",
                        () => resolve("RESOLVED"),
                        () => resolve("FAILED"),
                );
        });
        assert(
                contentResult === "FAILED",
                "content:// URIs still fail through the vendored/services path",
        );

        fs.rmSync(tmp, { recursive: true, force: true });
        if (failed) {
                console.error("\nSMOKE FAILED");
                process.exit(1);
        }
        console.log("\nSMOKE COMPLETE");
})().catch((error) => {
        console.error("SMOKE ERROR:", error);
        process.exit(1);
});
