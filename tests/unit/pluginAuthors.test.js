import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

import registryJson from "res/plugin-registry.json";

/**
 * v1.8.51 — plugin authorship regression: every official plugin row in the
 * marketplace must show its author (user: «Não vejo autores nos plugins
 * oficiais — tem que ser Carsai Mozambique ou simplesmente XCoder»).
 */
describe("plugin registry authorship", () => {
        it("credits every official plugin to Carsai Mozambique", () => {
                expect(registryJson.plugins.length).toBeGreaterThanOrEqual(50);
                for (const plugin of registryJson.plugins) {
                        expect(plugin.author?.name, plugin.id).toBe("Carsai Mozambique");
                        expect(plugin.author?.github, plugin.id).toBe("carsaimz");
                        expect(plugin.author_verified, plugin.id).toBe(true);
                }
        });

        it("ships the fixed drawing + inspector plugin versions", () => {
                const byId = Object.fromEntries(
                        registryJson.plugins.map((plugin) => [plugin.id, plugin]),
                );
                expect(byId["xcoder.inspector"].version).toBe("1.4.0");
                expect(byId["xcoder.sketch2code"].version).toBe("1.1.0");
                expect(byId["xcoder.icon-studio"].version).toBe("1.1.0");
        });

        it("keeps inspector changelogs documenting the Elements palette fix", () => {
                const inspector = registryJson.plugins.find(
                        (plugin) => plugin.id === "xcoder.inspector",
                );
                expect(inspector.changelogs).toContain("1.4.0");
                expect(inspector.changelogs.toLowerCase()).toContain("dark+");
        });
});

/**
 * v1.8.51 — the Downloads viewer, Inspector details drawer and the two
 * drawing tools introduced new UI strings; every installed language must
 * carry them (31 languages, hard requirement).
 */
describe("v1.8.51 i18n keys", () => {
        const NEW_KEYS = [
                "downloads folder",
                "downloads empty",
                "downloads open",
                "downloads copy path",
                "downloads items",
                "downloads delete confirm",
                "downloads deleted",
                "inspector details",
                "inspector hint",
                "ics output",
                "skc output",
                "skc hide output",
        ];

        it("exists in every language file", () => {
                const langDir = resolve(process.cwd(), "src/lang");
                const files = readdirSync(langDir).filter((file) => file.endsWith(".json"));
                expect(files.length).toBe(31);
                for (const file of files) {
                        const strings = JSON.parse(
                                readFileSync(resolve(langDir, file), "utf8"),
                        );
                        for (const key of NEW_KEYS) {
                                expect(typeof strings[key], `${file}: ${key}`).toBe("string");
                                expect(strings[key].length, `${file}: ${key}`).toBeGreaterThan(0);
                        }
                }
        });
});
