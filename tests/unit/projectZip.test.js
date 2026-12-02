// Export project as zip (lib/projectZip) — v1.8.53: packs the workspace
// into a .zip saved in Downloads. Pins the skip rules (node_modules in
// light mode, .git always), the relative paths inside the archive and the
// archive file name. Roadmap Batch X «Export project as zip».
import assert from "node:assert/strict";
import { beforeEach, describe, test, vi } from "vitest";

globalThis.strings = globalThis.strings || {};

const state = vi.hoisted(() => ({
  root: "file:///projects/demo",
  gitThrows: false,
  choice: "light",
  zipFiles: [],
  zipFolders: [],
  generateOpts: undefined,
  written: {},
  alerts: [],
  toasts: [],
  tree: {},
  files: {},
}));

vi.mock("components/toast", () => ({
  default: (message) => {
    state.toasts.push(message);
  },
}));
vi.mock("dialogs/alert", () => ({
  default: async (title, body) => {
    state.alerts.push({ title, body });
  },
}));
vi.mock("dialogs/loader", () => ({
  default: {
    create: () => ({
      setMessage: () => {},
      destroy: () => {},
    }),
    show: async () => async () => {},
  },
}));
vi.mock("dialogs/select", () => ({
  default: async () => state.choice,
}));
vi.mock("lib/git", () => ({
  gitRoot: async () => {
    if (state.gitThrows) throw new Error("no workspace");
    return state.root;
  },
}));
vi.mock("lib/downloadManager", () => ({
  defaultDownloadDir: () => "file:///downloads",
}));
vi.mock("fileSystem", () => ({
  default: (url) => ({
    lsDir: async () => state.tree[url] || [],
    readFile: async () => state.files[url],
    exists: async () => Boolean(state.tree[url]) || url in state.files,
    writeFile: async (content) => {
      state.written[url] = content;
    },
    createFile: async (name, content) => {
      state.written[`${url.replace(/\/$/, "")}/${name}`] = content;
    },
  }),
}));
vi.mock("jszip", () => ({
  default: class JSZipStub {
    constructor() {
      Object.assign(this, makeZipFolder(""));
    }
    async generateAsync(opts) {
      state.generateOpts = opts;
      return new ArrayBuffer(8);
    }
  },
}));

import {
  addToZip,
  exportProjectZipFlow,
  packDirectory,
  zipArchiveName,
} from "lib/projectZip";

/** Path-tracking zip folder stub (mirrors the real JSZip proxy API). */
function makeZipFolder(prefix = "") {
  return {
    file(name, content, opts) {
      state.zipFiles.push({
        path: prefix ? `${prefix}/${name}` : name,
        content,
        opts,
      });
      return this;
    },
    folder(name) {
      const full = prefix ? `${prefix}/${name}` : name;
      state.zipFolders.push(full);
      return makeZipFolder(full);
    },
  };
}

beforeEach(() => {
  state.choice = "light";
  state.gitThrows = false;
  state.zipFiles = [];
  state.zipFolders = [];
  state.generateOpts = undefined;
  state.written = {};
  state.alerts = [];
  state.toasts = [];
  state.root = "file:///projects/demo";
  state.tree = {
    "file:///projects/demo": [
      { name: "src", url: "file:///projects/demo/src", isDirectory: true },
      {
        name: "node_modules",
        url: "file:///projects/demo/node_modules",
        isDirectory: true,
      },
      { name: ".git", url: "file:///projects/demo/.git", isDirectory: true },
      { name: "README.md", url: "file:///projects/demo/README.md", isDirectory: false },
    ],
    "file:///projects/demo/src": [
      { name: "index.js", url: "file:///projects/demo/src/index.js", isDirectory: false },
    ],
    "file:///projects/demo/node_modules": [
      { name: "x.js", url: "file:///projects/demo/node_modules/x.js", isDirectory: false },
    ],
    "file:///projects/demo/.git": [
      { name: "HEAD", url: "file:///projects/demo/.git/HEAD", isDirectory: false },
    ],
  };
  state.files = {
    "file:///projects/demo/README.md": "readme",
    "file:///projects/demo/src/index.js": "console.log(1);",
    "file:///projects/demo/node_modules/x.js": "X",
    "file:///projects/demo/.git/HEAD": "ref: refs/heads/main",
  };
});

describe("packDirectory skip rules", () => {
  test("light mode skips node_modules and .git", async () => {
    await packDirectory("file:///projects/demo", makeZipFolder(), true);
    const paths = state.zipFiles.map((entry) => entry.path);
    assert.ok(paths.includes("README.md"));
    assert.ok(paths.includes("src/index.js"));
    assert.ok(!paths.some((path) => path.startsWith("node_modules")));
    assert.ok(!paths.some((path) => path.startsWith(".git")));
  });

  test("full mode keeps node_modules but never .git", async () => {
    await packDirectory("file:///projects/demo", makeZipFolder(), false);
    const paths = state.zipFiles.map((entry) => entry.path);
    assert.ok(paths.includes("node_modules/x.js"));
    assert.ok(!paths.some((path) => path.startsWith(".git")));
  });
});

describe("addToZip encoding flag", () => {
  test("strings are plain, binary gets {binary:true}", () => {
    const recorded = [];
    const zip = {
      file: (name, content, opts) => recorded.push({ name, content, opts }),
    };
    addToZip(zip, "text.md", "hello");
    addToZip(zip, "blob.bin", new Uint8Array([1, 2]));
    assert.equal(recorded[0].opts, undefined);
    assert.deepEqual(recorded[1].opts, { binary: true });
  });
});

describe("zipArchiveName", () => {
  test("project name plus UTC stamp", () => {
    const name = zipArchiveName(
      "demo",
      new Date(Date.UTC(2026, 11, 3, 9, 5)),
    );
    assert.equal(name, "demo-20261203-0905.zip");
  });

  test("sanitizes unsafe project names", () => {
    const name = zipArchiveName("my cool project!");
    assert.match(name, /^my-cool-project-\d{8}-\d{4}\.zip$/);
  });
});

describe("exportProjectZipFlow", () => {
  test("no project: alert, nothing written", async () => {
    state.root = "";
    await exportProjectZipFlow();
    assert.ok(
      state.alerts.some(({ body }) => /Open a project first/.test(body)),
    );
    assert.deepEqual(state.written, {});
  });

  test("gitRoot throwing degrades to the same alert", async () => {
    state.gitThrows = true;
    await exportProjectZipFlow();
    assert.ok(
      state.alerts.some(({ body }) => /Open a project first/.test(body)),
    );
    assert.deepEqual(state.written, {});
  });

  test("cancelled dialog: nothing written", async () => {
    state.choice = null;
    await exportProjectZipFlow();
    assert.deepEqual(state.written, {});
  });

  test("happy path: archive saved in Downloads with arraybuffer content", async () => {
    await exportProjectZipFlow();
    const keys = Object.keys(state.written);
    assert.equal(keys.length, 1);
    assert.match(keys[0], /^file:\/\/\/downloads\/demo-\d{8}-\d{4}\.zip$/);
    assert.ok(state.written[keys[0]] instanceof ArrayBuffer);
    assert.equal(state.generateOpts.type, "arraybuffer");
    assert.ok(
      state.toasts.some((message) => /Project exported/.test(message)),
    );
    const paths = state.zipFiles.map((entry) => entry.path);
    assert.ok(paths.includes("src/index.js"));
    assert.ok(!paths.some((path) => path.startsWith("node_modules")));
  });
});
