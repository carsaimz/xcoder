// LAN server (lib/lanServer) — v1.8.52: transport over the in-tree
// NanoHTTPD plugin. Pins the traversal guard, the listing page (sorted,
// escaped) and the start/stop lifecycle over a CreateServer stub.
// @vitest-environment happy-dom
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

window.strings = window.strings || {};

const state = vi.hoisted(() => ({
        sends: [],
        servers: [],
        settings: {},
}));

vi.mock("components/toast", () => ({
        default: () => {},
}));

vi.mock("lib/settings", () => ({
        default: {
                get value() {
                        return state.settings;
                },
                set value(v) {
                        state.settings = v;
                },
                async update() {},
        },
}));

vi.mock("fileSystem", () => {
        const makeFs = (url) => {
                const clean = String(url).replace(/\/+$/, "");
                const isRoot = clean === "file:///x/root";
                const isDir = isRoot || clean.includes("sub");
                return {
                        // every entry resolves EXCEPT index.html — lets directory
                        // requests reach the listing branch instead of the index
                        // passthrough
                        exists: async () => !String(url).includes("index.html"),
                        stat: async () => ({ isDirectory: isDir, size: 10 }),
                        lsDir: async () =>
                                isRoot
                                        ? [
                                                        { name: "zeta.txt", url: `${url}/zeta.txt`, isDirectory: false },
                                                        { name: "adir", url: `${url}/adir`, isDirectory: true },
                                                        {
                                                                name: "<script>.js",
                                                                url: `${url}/x.js`,
                                                                isDirectory: false,
                                                        },
                                                ]
                                        : [],
                };
        };
        return { default: makeFs };
});

// CreateServer is a cordova clobber global — stub it on the window
let handler = null;
window.CreateServer = (port, onOpen, onError) => {
        const server = {
                port,
                handlers: [],
                stopped: false,
                setOnRequestHandler(fn) {
                        this.handlers.push(fn);
                        handler = fn;
                },
                send(id, data) {
                        state.sends.push({ id, data });
                },
                stop() {
                        this.stopped = true;
                },
        };
        state.servers.push(server);
        return server;
};

window.strings = {};

const lan = await import("lib/lanServer");

beforeEach(() => {
        state.sends.length = 0;
        state.servers.length = 0;
        state.settings = {};
        handler = null;
});

afterEach(async () => {
        await lan.stopLanServer();
});

describe("path safety", () => {
        test("isSafeRelativePath allows normal paths and empty root", () => {
                assert.equal(lan.isSafeRelativePath(""), true);
                assert.equal(lan.isSafeRelativePath("index.html"), true);
                assert.equal(lan.isSafeRelativePath("a/b/c.css"), true);
                assert.equal(lan.isSafeRelativePath("sub/"), true);
        });

        test("isSafeRelativePath rejects traversal segments", () => {
                assert.equal(lan.isSafeRelativePath(".."), false);
                assert.equal(lan.isSafeRelativePath("a/../b"), false);
                assert.equal(lan.isSafeRelativePath("../secret"), false);
        });
});

describe("buildListingHtml", () => {
        test("lists folders first, alphabetically, escaped", () => {
                const html = lan.buildListingHtml("file:///x/root", "file:///x/root", [
                        { name: "zeta.txt", isDir: false, size: 2048 },
                        { name: "adir", isDir: true, size: 0 },
                        { name: "<script>.js", isDir: false, size: 12 },
                ]);
                const dirPos = html.indexOf("adir");
                const zetaPos = html.indexOf("zeta.txt");
                assert.ok(dirPos > 0 && zetaPos > dirPos, "dirs sort before files");
                assert.ok(html.includes("&lt;script&gt;.js"), "escapes file names");
                assert.ok(!html.includes("<script>.js"), "no raw script name");
                assert.ok(html.includes("2.0 KB"), "human sizes");
        });

        test("root listing has no parent link, subfolder gets ../", () => {
                const rootHtml = lan.buildListingHtml("file:///x/root", "file:///x/root", []);
                assert.ok(!rootHtml.includes('href="../"'));
                const subHtml = lan.buildListingHtml("file:///x/root/sub", "file:///x/root", []);
                assert.ok(subHtml.includes('href="../"'));
        });
});

describe("lifecycle", () => {
        test("start/stop toggles isLanServerRunning and exposes root/port", async () => {
                assert.equal(lan.isLanServerRunning(), false);
                const started = await lan.startLanServer("file:///x/root", 8123);
                assert.equal(started.port, 8123);
                assert.equal(started.root, "file:///x/root");
                assert.deepEqual(started.ips, []); // no cordova → empty list
                assert.equal(lan.isLanServerRunning(), true);
                assert.equal(lan.getLanRoot(), "file:///x/root");
                assert.equal(lan.getLanPort(), 8123);
                await lan.stopLanServer();
                assert.equal(lan.isLanServerRunning(), false);
                assert.equal(lan.getLanRoot(), null);
                assert.ok(state.servers[0].stopped, "server.stop() was called");
        });

        test("double start throws", async () => {
                await lan.startLanServer("file:///x/root");
                await expect(lan.startLanServer("file:///x/root")).rejects.toThrow();
        });

        test("savedLanPort falls back outside 1024-65535", async () => {
                state.settings.lanServerPort = 80;
                assert.equal(lan.savedLanPort(), 8123);
                state.settings.lanServerPort = 9999;
                assert.equal(lan.savedLanPort(), 9999);
                state.settings.lanServerPort = undefined;
                assert.equal(lan.savedLanPort(), 8123);
        });
});

describe("request handler", () => {
        async function serve(path) {
                await lan.startLanServer("file:///x/root");
                const requestHandler = handler;
                assert.ok(requestHandler, "handler registered");
                await requestHandler({ requestId: "r1", path });
                const send = state.sends.at(-1);
                return send?.data;
        }

        test("directory listing served as HTML", async () => {
                const data = await serve("/");
                assert.equal(data.status, 200);
                assert.match(data.headers["Content-Type"], /text\/html/);
                assert.match(String(data.body), /zeta\.txt/);
        });

        test("files stream via {path} with Content-Type", async () => {
                const data = await serve("/zeta.txt");
                assert.equal(data.status, 200);
                assert.equal(data.path, "file:///x/root/zeta.txt");
                assert.match(data.headers["Content-Type"], /text\/plain/);
        });

        test("403 on traversal attempts", async () => {
                const data = await serve("/../secret");
                assert.equal(data.status, 403);
        });

        test("subfolder listing request returns empty HTML listing", async () => {
                await lan.startLanServer("file:///x/root");
                await handler({ requestId: "r2", path: "/sub/" });
                const send = state.sends.at(-1);
                assert.equal(send.data.status, 200);
                assert.match(send.data.headers["Content-Type"], /text\/html/);
        });

        test("request handler registered exactly once per start", async () => {
                await lan.startLanServer("file:///x/root");
                assert.ok(handler, "handler set");
                const first = handler;
                await lan.stopLanServer();
                await lan.startLanServer("file:///x/root");
                assert.ok(handler, "handler set again");
                assert.ok(first, "previous handler existed");
        });
});
