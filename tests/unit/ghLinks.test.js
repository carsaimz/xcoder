// Web IDE deep links (lib/ghLinks) — v1.8.53: github.dev and Codespaces
// URL builders plus the browser flow (clipboard copy is a bonus). Roadmap
// Batch X «Codespaces deep link».
import assert from "node:assert/strict";
import { beforeEach, describe, test, vi } from "vitest";

globalThis.strings = globalThis.strings || {};

const state = vi.hoisted(() => ({
  repo: "carsaimz/xcoder",
  opened: [],
  copied: [],
}));

vi.mock("components/toast", () => ({
  default: () => {},
}));
vi.mock("lib/ghPullRequests", () => ({
  resolveTargetRepo: async () => state.repo,
}));
vi.mock("utils/clipboard", () => ({
  copyText: async (text) => {
    state.copied.push(text);
  },
}));

import { openWebIdeFlow, webIdeUrl } from "lib/ghLinks";

globalThis.system = { openInBrowser: (url) => state.opened.push(url) };

beforeEach(() => {
  state.repo = "carsaimz/xcoder";
  state.opened = [];
  state.copied = [];
});

describe("webIdeUrl builds the deep links", () => {
  test("github.dev for the plain repo", () => {
    assert.equal(webIdeUrl("carsaimz/xcoder"), "https://github.dev/carsaimz/xcoder");
  });

  test("codespaces.new for the codespaces kind", () => {
    assert.equal(
      webIdeUrl("carsaimz/xcoder", "codespaces"),
      "https://codespaces.new/carsaimz/xcoder",
    );
  });

  test("strips a trailing .git and slashes", () => {
    assert.equal(webIdeUrl("carsaimz/xcoder.git/"), "https://github.dev/carsaimz/xcoder");
    assert.equal(webIdeUrl("carsaimz/xcoder.git", "codespaces"), "https://codespaces.new/carsaimz/xcoder");
  });

  test("empty repo degrades to an empty URL", () => {
    assert.equal(webIdeUrl(""), "");
    assert.equal(webIdeUrl(undefined), "");
  });
});

describe("openWebIdeFlow resolves the repo and opens the browser", () => {
  test("opens github.dev and copies the URL", async () => {
    await openWebIdeFlow("dev");
    assert.deepEqual(state.opened, ["https://github.dev/carsaimz/xcoder"]);
    assert.deepEqual(state.copied, ["https://github.dev/carsaimz/xcoder"]);
  });

  test("opens Codespaces on request", async () => {
    await openWebIdeFlow("codespaces");
    assert.deepEqual(state.opened, ["https://codespaces.new/carsaimz/xcoder"]);
  });

  test("no repository resolved: nothing opens", async () => {
    state.repo = "";
    await openWebIdeFlow("dev");
    assert.deepEqual(state.opened, []);
  });
});
