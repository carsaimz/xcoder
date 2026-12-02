// @vitest-environment happy-dom
// Boot resilience (lib/settings) — v1.8.53: the app used to die on the
// splash screen ("storage is unavailable ... File encoding error") when
// settings.json existed but could not be read. These tests pin the new
// contract: init() always resolves, falls back to defaults, and heals an
// unreadable settings file by rewriting it with the defaults.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ instances: new Map() }));

vi.mock("fileSystem", () => ({
        default: (url) => {
                let inst = state.instances.get(url);
                if (!inst) {
                        inst = {
                                url,
                                __exists: true,
                                __deleted: false,
                                exists: vi.fn(async () => inst.__exists && !inst.__deleted),
                                readFile: vi.fn(async () => {
                                        const error = new Error("File encoding error");
                                        error.code = 5;
                                        throw error;
                                }),
                                delete: vi.fn(async () => {
                                        inst.__deleted = true;
                                }),
                                createFile: vi.fn(async () => {}),
                                writeFile: vi.fn(async () => {}),
                                stat: vi.fn(async () => ({})),
                        };
                        state.instances.set(url, inst);
                }
                return inst;
        },
}));

vi.mock("theme/builder", () => ({
        default: class ThemeBuilder {
                constructor(name) {
                        this.name = name;
                }
                static fromJSON(json) {
                        return { name: "fromJSON", json };
                }
                toJSON() {
                        return { name: this.name };
                }
        },
}));
vi.mock("theme/list", () => ({ default: { update: vi.fn() } }));
vi.mock("theme/preInstalled", () => ({
        getSystemEditorTheme: () => "vscodeDark",
}));
vi.mock("lib/systemConfiguration", () => ({ isDeviceDarkTheme: () => false }));
vi.mock("lib/config", () => ({ default: {} }));
vi.mock("lib/lang", () => ({
        default: { set: vi.fn() },
        detectDefaultLanguage: () => "en-us",
}));

function storageInstance(url) {
        return state.instances.get(url);
}

async function boot() {
        const { default: settings } = await import("lib/settings");
        await settings.init();
        return settings;
}

describe("settings boot resilience", () => {
        beforeEach(() => {
                vi.resetModules();
                state.instances.clear();
                vi.clearAllMocks();
                globalThis.DATA_STORAGE = "file:///data/";
                globalThis.strings = globalThis.strings || {};
        });

        afterEach(() => {
                vi.restoreAllMocks();
        });

        test("resolves with defaults when settings.json exists but cannot be read (code 5) and heals the file", async () => {
                const fsOperation = (await import("fileSystem")).default;
                const Url = (await import("utils/Url")).default;
                const settingsUrl = Url.join(globalThis.DATA_STORAGE, "settings.json");
                const inst = fsOperation(settingsUrl);

                const settings = await boot();

                assert.equal(settings.value.lang, "en-us");
                assert.equal(inst.delete.mock.calls.length, 1);
                assert.equal(inst.writeFile.mock.calls.length, 1);
        });

        test("resolves with defaults when the settings file cannot even be resolved (code 5 on exists)", async () => {
                const fsOperation = (await import("fileSystem")).default;
                const Url = (await import("utils/Url")).default;
                const inst = fsOperation(Url.join(globalThis.DATA_STORAGE, "settings.json"));
                inst.exists.mockImplementation(async () => {
                        const error = new Error("File encoding error");
                        error.code = 5;
                        throw error;
                });

                const settings = await boot();

                assert.equal(settings.value.lang, "en-us");
        });

        test("resolves with defaults when the settings file is not readable (code 4)", async () => {
                const fsOperation = (await import("fileSystem")).default;
                const Url = (await import("utils/Url")).default;
                const inst = fsOperation(Url.join(globalThis.DATA_STORAGE, "settings.json"));
                inst.readFile.mockImplementation(async () => {
                        const error = new Error("File not readable");
                        error.code = 4;
                        throw error;
                });

                const settings = await boot();

                assert.equal(settings.value.lang, "en-us");
                assert.equal(inst.delete.mock.calls.length, 1);
        });

        test("first run (no settings file) writes defaults and never rejects", async () => {
                const fsOperation = (await import("fileSystem")).default;
                const Url = (await import("utils/Url")).default;
                const settingsUrl = Url.join(globalThis.DATA_STORAGE, "settings.json");
                const inst = fsOperation(settingsUrl);
                inst.__exists = false;

                const settings = await boot();

                assert.equal(settings.value.lang, "en-us");
                assert.equal(inst.readFile.mock.calls.length, 0);
                assert.equal(inst.writeFile.mock.calls.length, 1);
                const dataInst = storageInstance(globalThis.DATA_STORAGE);
                assert.ok(dataInst, "DATA_STORAGE fs instance created");
                assert.equal(dataInst.createFile.mock.calls.length, 1);
        });

        test("corrupt JSON content resets to defaults without rejecting", async () => {
                const fsOperation = (await import("fileSystem")).default;
                const Url = (await import("utils/Url")).default;
                const inst = fsOperation(Url.join(globalThis.DATA_STORAGE, "settings.json"));
                inst.readFile.mockResolvedValue("{oops");

                const settings = await boot();

                assert.equal(settings.value.lang, "en-us");
                assert.equal(inst.writeFile.mock.calls.length, 1);
        });

        test("valid settings JSON still restores the stored values", async () => {
                const fsOperation = (await import("fileSystem")).default;
                const Url = (await import("utils/Url")).default;
                const inst = fsOperation(Url.join(globalThis.DATA_STORAGE, "settings.json"));
                inst.readFile.mockResolvedValue(
                        JSON.stringify({ lang: "pt-br", showShareButton: true }),
                );

                const settings = await boot();

                assert.equal(settings.value.lang, "pt-br");
                assert.equal(settings.value.showShareButton, true);
                // missing keys are backfilled from the defaults
                assert.equal(settings.value.marketplaceUrl, "");
                assert.equal(inst.delete.mock.calls.length, 0);
        });

        test("init() never rejects even when every storage call explodes", async () => {
                const fsOperation = (await import("fileSystem")).default;
                const Url = (await import("utils/Url")).default;
                const settingsUrl = Url.join(globalThis.DATA_STORAGE, "settings.json");
                const inst = fsOperation(settingsUrl);
                inst.exists.mockRejectedValue(new Error("Security error"));
                inst.delete.mockRejectedValue(new Error("Security error"));

                await expect(boot()).resolves.toBeDefined();
        });
});
