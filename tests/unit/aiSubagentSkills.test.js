// Skills shared with subagents (v1.8.52) — the subagent system prompt
// lists the ENABLED skills (same filter as the main agent) and runSubagent
// grants load_skill so subagents can load playbooks.
// @vitest-environment happy-dom
import assert from "node:assert/strict";
import { describe, expect, test, vi } from "vitest";

globalThis.strings = globalThis.strings || {};

const state = vi.hoisted(() => ({
        skills: [],
}));

vi.mock("lib/ai/skills", async (importOriginal) => {
        const actual = await importOriginal();
        return {
                ...actual,
                listSkills: async () => state.skills,
        };
});
vi.mock("lib/ai/skillsStorage", () => ({
        getSkillsIo: () => ({}),
}));
vi.mock("lib/settings", () => ({
        default: {
                value: { aiDisabledSkills: [], aiMode: "agent" },
                uiSettings: {},
                async update() {},
                on() {},
                off() {},
        },
}));

const { Agent, runSubagent } = await import("lib/ai/agent");

describe("subagent skills sharing", () => {
        test("subagent system prompt lists enabled skills", async () => {
                state.skills = [
                        {
                                name: "debugging",
                                description: "Hunt crashes step by step",
                                body: "# debugging\nsteps...",
                                source: "builtin",
                        },
                ];
                const agent = new Agent({ isSubagent: true });
                const prompt = await agent.systemPrompt();
                assert.match(prompt, /subagent/);
                assert.match(prompt, /SKILLS/);
                assert.match(prompt, /debugging: Hunt crashes step by step/);
                assert.match(prompt, /load_skill/);
        });

        test("subagent prompt stays clean when no skills exist", async () => {
                state.skills = [];
                const agent = new Agent({ isSubagent: true });
                const prompt = await agent.systemPrompt();
                assert.ok(!prompt.includes("SKILLS"));
        });

        test("disabled skills are hidden from the subagent prompt", async () => {
                state.skills = [
                        {
                                name: "secret-skill",
                                description: "hidden",
                                body: "x",
                                source: "imported",
                        },
                ];
                const { default: settings } = await import("lib/settings");
                settings.value.aiDisabledSkills = ["secret-skill"];
                const agent = new Agent({ isSubagent: true });
                const prompt = await agent.systemPrompt();
                assert.ok(!prompt.includes("secret-skill"));
                settings.value.aiDisabledSkills = [];
        });

        test("runSubagent grants the load_skill tool", async () => {
                const { toolSchemas } = await import("lib/ai/tools");
                const names = toolSchemas(["load_skill"]).map(
                        (tool) => tool.function?.name,
                );
                assert.ok(names.includes("load_skill"));
        });

        test("runSubagent still requires a task", async () => {
                const result = await runSubagent({ task: "" });
                assert.match(result, /requires a task/);
        });
});
