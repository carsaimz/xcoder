// Gists (lib/ghGists) — v1.8.52: list/create/view/save/delete flows ride
// on ghApiGet/ghApiSend. These tests pin the API surface and the guards
// (token required, file required, correct endpoints/payloads).
import assert from "node:assert/strict";
import { beforeEach, describe, expect, test, vi } from "vitest";

globalThis.strings = globalThis.strings || {};

const state = vi.hoisted(() => ({
        calls: [],
        token: "tok-123",
}));

vi.mock("components/toast", () => ({
        default: () => {},
}));
vi.mock("dialogs/alert", () => ({
        default: async () => {},
}));
vi.mock("dialogs/confirm", () => ({
        default: async () => true,
}));
vi.mock("dialogs/loader", () => ({
        default: { show: async () => async () => {} },
}));
vi.mock("dialogs/prompt", () => ({
        default: async () => "",
}));
vi.mock("dialogs/select", () => ({
        default: async () => undefined,
}));
vi.mock("lib/settings", () => ({
        default: {
                value: {},
                async update() {},
        },
}));
vi.mock("lib/downloadManager", () => ({
        defaultDownloadDir: () => "file:///downloads",
}));
vi.mock("lib/openFile", () => ({
        default: async () => {},
}));
vi.mock("fileSystem", () => ({
        default: () => ({
                exists: async () => true,
        }),
}));
vi.mock("lib/ghRepos", () => ({
        ghToken: () => state.token,
        ghApiGet: async (url, token) => {
                state.calls.push({ kind: "GET", url, token });
                return [];
        },
        ghApiSend: async (method, url, body, token) => {
                state.calls.push({ kind: method, url, body, token });
                return { id: "g1", html_url: "https://gist.github.com/x/g1" };
        },
}));

const ghGists = await import("lib/ghGists");

beforeEach(() => {
        state.calls.length = 0;
        state.token = "tok-123";
});

describe("ghGists API surface", () => {
        test("listGhGists hits /gists with the session token", async () => {
                const gists = await ghGists.listGhGists();
                assert.deepEqual(gists, []);
                const call = state.calls.at(-1);
                assert.equal(call.kind, "GET");
                assert.equal(call.url, "https://api.github.com/gists?per_page=100");
                assert.equal(call.token, "tok-123");
        });

        test("listGhGists without a token throws the friendly error", async () => {
                state.token = "";
                await expect(ghGists.listGhGists()).rejects.toThrow(/sign in|token/i);
        });

        test("createGhGist POSTs files/description/public", async () => {
                const gist = await ghGists.createGhGist({
                        filename: "a.js",
                        content: "console.log(1)",
                        description: "demo",
                        isPublic: true,
                });
                assert.equal(gist.id, "g1");
                const call = state.calls.at(-1);
                assert.equal(call.kind, "POST");
                assert.equal(call.url, "https://api.github.com/gists");
                assert.deepEqual(call.body, {
                        description: "demo",
                        files: { "a.js": { content: "console.log(1)" } },
                        public: true,
                });
        });

        test("createGhGist refuses empty filename", async () => {
                await expect(
                        ghGists.createGhGist({ filename: "", content: "x" }),
                ).rejects.toThrow();
                assert.equal(state.calls.length, 0);
        });

        test("updateGhGist PATCHes description/files", async () => {
                await ghGists.updateGhGist("g1", { description: "new" });
                const call = state.calls.at(-1);
                assert.equal(call.kind, "PATCH");
                assert.equal(call.url, "https://api.github.com/gists/g1");
                assert.deepEqual(call.body, { description: "new" });
        });

        test("deleteGhGist sends DELETE to the gist", async () => {
                await ghGists.deleteGhGist("g9");
                const call = state.calls.at(-1);
                assert.equal(call.kind, "DELETE");
                assert.equal(call.url, "https://api.github.com/gists/g9");
                assert.deepEqual(call.body, {});
        });

        test("getGhGist GETs one gist by id", async () => {
                await ghGists.getGhGist("g2");
                const call = state.calls.at(-1);
                assert.equal(call.kind, "GET");
                assert.equal(call.url, "https://api.github.com/gists/g2");
        });
});

describe("ghGists flows guard the session", () => {
        test("gistsFlow without a token does not hit the API", async () => {
                state.token = "";
                await ghGists.gistsFlow();
                assert.equal(state.calls.length, 0);
        });
});
