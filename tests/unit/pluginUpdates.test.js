// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regression for the v1.8.50 finding: plugins installed months ago were
 * NEVER updated because checkPluginsUpdate returned [] unconditionally.
 * The Inspector plugin shipped 1.1.0 → 1.2.0 → 1.3.0 while devices kept
 * running the first zip — the user-visible "plugin Inspector ainda
 * continua do mesmo jeito". These tests lock in real detection against
 * the bundled registry + the auto-update runner.
 */

const installedManifests = new Map();

vi.mock("fileSystem", () => {
        const fsOperation = (path) => ({
                exists: () =>
                        Promise.resolve(
                                String(path).endsWith("/plugins") ||
                                        installedManifests.has(String(path)),
                        ),
                lsDir: () =>
                        Promise.resolve(
                                [...installedManifests.keys()].map((key) => ({
                                        url: key.replace(/\/plugin\.json$/, ""),
                                })),
                        ),
                readFile: (encoding) => {
                        const value = installedManifests.get(String(path));
                        return Promise.resolve(
                                encoding === "json" ? value : JSON.stringify(value),
                        );
                },
        });
        fsOperation.default = fsOperation;
        return { default: fsOperation };
});

vi.mock("lib/pluginRegistry", () => {
        const registry = new Map();
        return {
                default: {
                        async get(id) {
                                return registry.get(id) || null;
                        },
                        __set(id, entry) {
                                registry.set(id, entry);
                        },
                },
        };
});

vi.mock("utils/Url", () => ({
        default: {
                basename: (p) => String(p).split("/").filter(Boolean).pop(),
                join: (...parts) => String(parts.join("/")),
                dirname: (p) => String(p).split("/").slice(0, -1).join("/") || "/",
        },
}));

vi.mock("lib/installPlugin", () => ({
        default: vi.fn(async (id) => {
                installCalls.push(id);
                installedManifests.set(
                        `/data/plugins/${id}/plugin.json`,
                        JSON.parse(JSON.stringify(latestFor(id))),
                );
        }),
}));
vi.mock("lib/settings", () => ({
        default: { value: { pluginsDisabled: {} } },
}));
vi.mock("components/toast", () => ({ default: vi.fn() }));
vi.mock("utils/version", async (importOriginal) => {
        const mod = await importOriginal();
        return mod;
});

const installCalls = [];
/** @type {Map<string, object>} */
const registryEntries = new Map();
/** @type {Map<string, object>} */
const latestVersions = new Map();

function latestFor(id) {
        return { version: registryEntries.get(id).version };
}

describe("marketplace plugin updates (v1.8.50)", () => {
        let checkPluginsUpdate;
        let outdatedPlugins;
        let autoUpdatePlugins;
        let registry;

        beforeEach(async () => {
                installCalls.length = 0;
                installedManifests.clear();
                vi.resetModules();
                ({ default: checkPluginsUpdate, outdatedPlugins } = await import(
                        "lib/checkPluginsUpdate"
                ));
                autoUpdatePlugins = (await import("lib/pluginUpdates")).default;
                registry = (await import("lib/pluginRegistry")).default;

                registryEntries.clear();
                registryEntries.set("xcoder.inspector", {
                        id: "xcoder.inspector",
                        name: "Inspector",
                        version: "1.3.0",
                        source: "https://example.com/inspector.zip",
                });
                registryEntries.set("xcoder.word-count", {
                        id: "xcoder.word-count",
                        name: "Word Count",
                        version: "1.0.0",
                });
                for (const [id, entry] of registryEntries) {
                        registry.__set(id, entry);
                }
                global.PLUGIN_DIR = "/data/plugins";
        });

        afterEach(() => {
                vi.clearAllMocks();
        });

        it("flags installed plugins older than the registry", async () => {
                installedManifests.set("/data/plugins/xcoder.inspector/plugin.json", {
                        id: "xcoder.inspector",
                        version: "1.0.0",
                });
                const outdated = await outdatedPlugins();
                expect(outdated).toHaveLength(1);
                expect(outdated[0]).toMatchObject({
                        id: "xcoder.inspector",
                        installed: "1.0.0",
                        latest: "1.3.0",
                });
                expect(await checkPluginsUpdate()).toEqual(["xcoder.inspector"]);
        });

        it("reports nothing for up-to-date or unknown plugins", async () => {
                installedManifests.set("/data/plugins/xcoder.inspector/plugin.json", {
                        id: "xcoder.inspector",
                        version: "1.3.0",
                });
                installedManifests.set("/data/plugins/xcoder.not-registered/plugin.json", {
                        id: "xcoder.not-registered",
                        version: "9.9.9",
                });
                expect(await checkPluginsUpdate()).toEqual([]);
        });

        it("auto-updates outdated plugins through the silent installer", async () => {
                installedManifests.set("/data/plugins/xcoder.inspector/plugin.json", {
                        id: "xcoder.inspector",
                        version: "1.0.0",
                });
                const updated = await autoUpdatePlugins();
                expect(installCalls).toEqual(["xcoder.inspector"]);
                expect(updated).toHaveLength(1);
                expect(updated[0].latest).toBe("1.3.0");
                // manifest refreshed by the mocked installer — second sweep is clean
                expect(await checkPluginsUpdate()).toEqual([]);
        });

        it("keeps disabled plugins on the file-refresh path (no reload)", async () => {
                const settings = (await import("lib/settings")).default;
                settings.value.pluginsDisabled = { "xcoder.inspector": true };
                installedManifests.set("/data/plugins/xcoder.inspector/plugin.json", {
                        id: "xcoder.inspector",
                        version: "1.0.0",
                });
                const installPlugin = (await import("lib/installPlugin")).default;
                await autoUpdatePlugins();
                expect(installPlugin).toHaveBeenCalledWith(
                        "xcoder.inspector",
                        "Inspector",
                        undefined,
                        false,
                        { silent: true, hotReload: false },
                );
        });
});
