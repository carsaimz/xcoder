// Rendered in-app changelog (lib/changelogViewer) — v1.8.53: fetches
// CHANGELOG.md, extracts the current version's section with the shared
// parser and opens it as an editor tab. Roadmap Batch U «Rendered in-app
// changelog».
import assert from "node:assert/strict";
import { beforeEach, describe, expect, test, vi } from "vitest";

globalThis.strings = globalThis.strings || {};
globalThis.CACHE_STORAGE = "file:///cache";
globalThis.BuildInfo = { version: "1.8.53" };

const state = vi.hoisted(() => ({
  markdown: "",
  nativeFails: false,
  fetchFails: false,
  fetchStatus: 404,
  files: {},
  opened: [],
  alerts: [],
}));

vi.mock("components/toast", () => ({
  default: () => {},
}));
vi.mock("dialogs/alert", () => ({
  default: async (title, body) => {
    state.alerts.push({ title, body });
  },
}));
vi.mock("dialogs/loader", () => ({
  default: { show: async () => async () => {} },
}));
vi.mock("lib/ghRepos", () => ({
  ghToken: () => "tok-changelog",
  ghApiGetText: async (url) => {
    if (state.nativeFails) throw new Error("native transport down");
    return state.markdown;
  },
}));
vi.mock("lib/openFile", () => ({
  default: async (uri, opts) => {
    state.opened.push({ uri, opts });
  },
}));
vi.mock("fileSystem", () => ({
  default: (url) => ({
    exists: async () => url in state.files,
    writeFile: async (content) => {
      state.files[url] = content;
    },
    createFile: async (name, content) => {
      state.files[`${url.replace(/\/$/, "")}/${name}`] = content;
    },
  }),
}));

import {
  appVersion,
  fetchChangelogText,
  openChangelogFlow,
} from "lib/changelogViewer";

const MD = [
  "## [1.8.53] - 2026-12-03",
  "",
  "- gists and pull requests in the Git panel",
  "- LAN server page",
  "",
  "## [1.8.52] - 2026-12-01",
  "",
  "- older stuff",
].join("\n");

beforeEach(() => {
  state.markdown = MD;
  state.nativeFails = false;
  state.fetchFails = false;
  state.files = {};
  state.opened = [];
  state.alerts = [];
  globalThis.fetch = async (url) => {
    if (state.fetchFails) return { ok: false, status: state.fetchStatus };
    return { ok: true, text: async () => state.markdown };
  };
});

describe("appVersion", () => {
  test("reads the cordova BuildInfo global", () => {
    assert.equal(appVersion(), "1.8.53");
  });
});

describe("fetchChangelogText", () => {
  test("native transport first, plain fetch as fallback", async () => {
    const text = await fetchChangelogText();
    assert.match(text, /1\.8\.53/);

    state.nativeFails = true;
    const fallback = await fetchChangelogText();
    assert.match(fallback, /1\.8\.53/);
  });

  test("both transports failing throws the status", async () => {
    state.nativeFails = true;
    state.fetchFails = true;
    await expect(fetchChangelogText()).rejects.toThrow(/status 404/);
  });
});

describe("openChangelogFlow", () => {
  test("opens the current version section as an editor tab", async () => {
    await openChangelogFlow();
    assert.equal(state.opened.length, 1);
    assert.equal(state.opened[0].uri, "file:///cache/changelog-1.8.53.md");
    assert.equal(state.opened[0].opts.render, true);
    const content = state.files["file:///cache/changelog-1.8.53.md"];
    assert.match(content, /# Changelog 1\.8\.53/);
    assert.match(content, /LAN server page/);
    assert.doesNotMatch(content, /older stuff/);
  });

  test("unknown version opens the whole changelog", async () => {
    globalThis.BuildInfo = { version: "9.9.9" };
    await openChangelogFlow();
    assert.equal(state.opened[0].uri, "file:///cache/changelog.md");
    assert.match(state.files["file:///cache/changelog.md"], /older stuff/);
    globalThis.BuildInfo = { version: "1.8.53" };
  });

  test("failed fetch shows the changelog failed alert", async () => {
    state.nativeFails = true;
    state.fetchFails = true;
    await openChangelogFlow();
    assert.equal(state.opened.length, 0);
    assert.ok(
      state.alerts.some(({ body }) => /Could not load the changelog/.test(body)),
    );
  });
});
