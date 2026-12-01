// Pull requests (lib/ghPullRequests) — v1.8.52: list/create/merge/close
// flows on top of ghApiGet/ghApiSend. Pins endpoint shapes, payload
// fields and the remote-URL → owner/repo resolution chain.
import assert from "node:assert/strict";
import { beforeEach, describe, expect, test, vi } from "vitest";

globalThis.strings = globalThis.strings || {};

const state = vi.hoisted(() => ({
        calls: [],
        token: "tok-9",
        remote: "",
        ghRepo: "",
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
                get value() {
                        return { ghRepo: state.ghRepo, ghBranch: "main" };
                },
                async update() {},
        },
}));
vi.mock("lib/git", () => ({
        remoteUrl: async () => state.remote,
        currentBranch: async () => "work",
        log: async () => [],
}));
vi.mock("lib/ghRepos", () => ({
        ghToken: () => state.token,
        chooseGhRepo: async () => null,
        ghApiGet: async (url, token) => {
                state.calls.push({ kind: "GET", url, token });
                return { default_branch: "main" };
        },
        ghApiSend: async (method, url, body, token) => {
                state.calls.push({ kind: method, url, body, token });
                return { merged: true, sha: "abc1234def" };
        },
        ghApiGetText: async (url, token) => {
                state.calls.push({ kind: "GET_TEXT", url, token });
                return "diff --git a/x b/x";
        },
}));

const prs = await import("lib/ghPullRequests");

beforeEach(() => {
        state.calls.length = 0;
        state.token = "tok-9";
        state.remote = "";
        state.ghRepo = "";
});

describe("parseOwnerRepo", () => {
        test("parses https remotes with and without .git", () => {
                assert.equal(
                        prs.parseOwnerRepo("https://github.com/owner/repo.git"),
                        "owner/repo",
                );
                assert.equal(
                        prs.parseOwnerRepo("https://github.com/owner/repo"),
                        "owner/repo",
                );
                assert.equal(
                        prs.parseOwnerRepo("https://github.com/owner/repo/"),
                        "owner/repo",
                );
        });

        test("parses ssh remotes", () => {
                assert.equal(
                        prs.parseOwnerRepo("git@github.com:owner/repo.git"),
                        "owner/repo",
                );
        });

        test("rejects non-github and garbage remotes", () => {
                assert.equal(prs.parseOwnerRepo("https://gitlab.com/o/r.git"), "");
                assert.equal(prs.parseOwnerRepo(""), "");
                assert.equal(prs.parseOwnerRepo("not a url"), "");
        });
});

describe("PR API surface", () => {
        test("listGhPullRequests hits the repo pulls endpoint (open)", async () => {
                const list = await prs.listGhPullRequests("o/r");
                assert.deepEqual(list, []);
                const call = state.calls.at(-1);
                assert.equal(
                        call.url,
                        "https://api.github.com/repos/o/r/pulls?state=open&per_page=50",
                );
                assert.equal(call.token, "tok-9");
        });

        test("listGhPullRequests without token throws", async () => {
                state.token = "";
                await expect(prs.listGhPullRequests("o/r")).rejects.toThrow(
                        /sign in|token/i,
                );
        });

        test("createGhPullRequest POSTs head/base/title/body", async () => {
                await prs.createGhPullRequest("o/r", {
                        head: "work",
                        base: "main",
                        title: "feat: x",
                        body: "details",
                });
                const call = state.calls.at(-1);
                assert.equal(call.kind, "POST");
                assert.equal(call.url, "https://api.github.com/repos/o/r/pulls");
                assert.deepEqual(call.body, {
                        head: "work",
                        base: "main",
                        title: "feat: x",
                        body: "details",
                        draft: false,
                });
        });

        test("mergeGhPullRequest PUTs the merge endpoint with the method", async () => {
                const result = await prs.mergeGhPullRequest("o/r", 7, "squash");
                assert.equal(result.merged, true);
                const call = state.calls.at(-1);
                assert.equal(call.kind, "PUT");
                assert.equal(
                        call.url,
                        "https://api.github.com/repos/o/r/pulls/7/merge",
                );
                assert.deepEqual(call.body, { merge_method: "squash" });
        });

        test("setGhPullRequestState PATCHes closed/open", async () => {
                await prs.setGhPullRequestState("o/r", 3, "closed");
                const call = state.calls.at(-1);
                assert.equal(call.kind, "PATCH");
                assert.equal(call.url, "https://api.github.com/repos/o/r/pulls/3");
                assert.deepEqual(call.body, { state: "closed" });
        });

        test("fetchGhPullRequestDiff uses the github.com .diff endpoint", async () => {
                const text = await prs.fetchGhPullRequestDiff("o/r", 12);
                assert.match(text, /diff --git/);
                const call = state.calls.at(-1);
                assert.equal(call.kind, "GET_TEXT");
                assert.equal(call.url, "https://github.com/o/r/pull/12.diff");
        });

        test("fetchDefaultBranch falls back to the repo's default_branch", async () => {
                const branch = await prs.fetchDefaultBranch("o/r");
                assert.equal(branch, "main");
        });
});

describe("resolveTargetRepo", () => {
        test("prefers the project remote URL", async () => {
                state.remote = "https://github.com/carsaimz/xcoder.git";
                assert.equal(await prs.resolveTargetRepo(), "carsaimz/xcoder");
        });

        test("falls back to the saved ghRepo setting", async () => {
                state.remote = "";
                state.ghRepo = "carsaimz/xcoder-web";
                assert.equal(await prs.resolveTargetRepo(), "carsaimz/xcoder-web");
        });

        test("returns null when nothing resolves and the picker is cancelled", async () => {
                state.remote = "";
                state.ghRepo = "";
                assert.equal(await prs.resolveTargetRepo(), null);
        });
});
