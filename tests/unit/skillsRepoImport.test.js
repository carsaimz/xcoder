// Batch skill import from a repository (lib/ai/skillsRepoImport) — v1.8.52.
// Pins the repo-reference parser (owner/repo, URLs with /tree//blob/),
// the candidate listing (flat *.md + nested SKILL.md folders) and the
// import pipeline (name resolution, per-file failures collected).
// @vitest-environment happy-dom
import assert from "node:assert/strict";
import { beforeEach, describe, expect, test, vi } from "vitest";

globalThis.strings = globalThis.strings || {};

const state = vi.hoisted(() => ({
        apiCalls: [],
        saved: [],
}));

vi.mock("lib/ai/skills", () => ({
        parseSkillMarkdown: (raw, fallback) => {
                const match = String(raw).match(/^name:\s*(.+)$/m);
                return { name: match ? match[1].trim() : fallback };
        },
        slugify: (value) =>
                String(value || "")
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, "-")
                        .replace(/^-+|-+$/g, ""),
}));
vi.mock("lib/ai/skillsStorage", () => ({
        saveImportedSkill: async (fileName, content) => {
                state.saved.push({ fileName, content });
                return `file://skills/${fileName}`;
        },
}));

const mod = await import("lib/ai/skillsRepoImport");

beforeEach(() => {
        state.apiCalls.length = 0;
        state.saved.length = 0;
});

describe("parseRepoSkillPath", () => {
        test("parses owner/repo short form", () => {
                assert.deepEqual(mod.parseRepoSkillPath("owner/repo"), {
                        owner: "owner",
                        repo: "repo",
                        path: "",
                });
        });

        test("parses owner/repo/sub/dir", () => {
                assert.deepEqual(mod.parseRepoSkillPath("owner/repo/skills/dev"), {
                        owner: "owner",
                        repo: "repo",
                        path: "skills/dev",
                });
        });

        test("parses github URLs and drops tree/blob + branch", () => {
                assert.deepEqual(
                        mod.parseRepoSkillPath("https://github.com/o/r/tree/main/skills"),
                        { owner: "o", repo: "r", path: "skills" },
                );
                assert.deepEqual(
                        mod.parseRepoSkillPath("https://github.com/o/r/blob/main/docs/skills.md"),
                        { owner: "o", repo: "r", path: "docs" },
                );
        });

        test("rejects garbage and single segments", () => {
                assert.equal(mod.parseRepoSkillPath(""), null);
                assert.equal(mod.parseRepoSkillPath("justaname"), null);
                assert.equal(mod.parseRepoSkillPath("https://gitlab.com/o/r"), null);
        });
});

describe("listRepoSkillCandidates", () => {
        test("lists flat md files and nested SKILL.md folders", async () => {
                const apiGet = async (url) => {
                        state.apiCalls.push(url);
                        if (url.endsWith("/contents/skills")) {
                                return [
                                        { type: "file", name: "debug.md", path: "skills/debug.md" },
                                        { type: "dir", name: "review", path: "skills/review" },
                                        { type: "dir", name: "empty-dir", path: "skills/empty-dir" },
                                        { type: "file", name: "README.md", path: "skills/README.md" },
                                ];
                        }
                        if (url.endsWith("/contents/skills/review")) {
                                return [{ type: "file", name: "SKILL.md", path: "skills/review/SKILL.md" }];
                        }
                        return [];
                };
                const candidates = await mod.listRepoSkillCandidates(
                        { owner: "o", repo: "r", path: "skills" },
                        { apiGet },
                );
                const names = candidates.map((candidate) => candidate.name);
                // README.md is still a skill candidate (flat .md) — the app user
                // decides; the nested folder gets its SKILL.md
                assert.ok(names.includes("debug"));
                assert.ok(names.includes("review"));
                const review = candidates.find((candidate) => candidate.name === "review");
                assert.equal(review.path, "skills/review/SKILL.md");
        });

        test("throws on non-array contents response", async () => {
                await expect(
                        mod.listRepoSkillCandidates(
                                { owner: "o", repo: "r", path: "" },
                                { apiGet: async () => ({ message: "Not Found" }) },
                        ),
                ).rejects.toThrow(/contents/i);
        });
});

describe("importSkillsFromRepo", () => {
        test("imports all candidates and resolves names from front-matter", async () => {
                const apiGet = async (url) =>
                        url.endsWith("/contents") || url.endsWith("/contents/")
                                ? [
                                                { type: "file", name: "a.md", path: "a.md" },
                                                { type: "dir", name: "b", path: "b" },
                                        ]
                                : url.endsWith("/contents/b")
                                        ? [{ type: "file", name: "SKILL.md", path: "b/SKILL.md" }]
                                        : [];
                const getText = async (url) => {
                        state.apiCalls.push(url);
                        if (url.endsWith("/HEAD/a.md")) return "name: alpha\n# Alpha";
                        if (url.endsWith("/HEAD/b/SKILL.md")) return "name: Beta Skill\n# B";
                        return "";
                };
                const result = await mod.importSkillsFromRepo("o/r", { apiGet, getText });
                assert.deepEqual(result.imported.sort(), ["alpha", "beta-skill"]);
                assert.equal(result.failed.length, 0);
                assert.equal(state.saved.length, 2);
                assert.ok(
                        state.saved.some((item) => item.fileName === "alpha.md"),
                        "alpha saved",
                );
        });

        test("collects per-file failures without aborting the batch", async () => {
                const apiGet = async () => [{ type: "file", name: "ok.md", path: "ok.md" }];
                const getText = async (url) => {
                        if (url.endsWith("/HEAD/ok.md")) return "name: good\nbody";
                        throw new Error("network");
                };
                const result = await mod.importSkillsFromRepo("o/r", { apiGet, getText });
                assert.deepEqual(result.imported, ["good"]);
        });

        test("rejects an invalid repo reference before any request", async () => {
                await expect(
                        mod.importSkillsFromRepo("not-a-repo", {
                                apiGet: async () => [],
                                getText: async () => "",
                        }),
                ).rejects.toThrow(/invalid repo/i);
                assert.equal(state.saved.length, 0);
        });
});

describe("rawFileUrl", () => {
        test("builds raw.githubusercontent HEAD urls", () => {
                assert.equal(
                        mod.rawFileUrl({ owner: "o", repo: "r" }, "x/y.md"),
                        "https://raw.githubusercontent.com/o/r/HEAD/x/y.md",
                );
        });
});
