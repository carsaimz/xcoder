import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { afterEach, test } from "vitest";

/**
 * desktop/services.cjs — Executor.spawn("@shell") resolves to the user's
 * real host shell (v1.8.53 desktop terminal). The Android AXS/Alpine sandbox
 * never runs on desktop, so the terminal spawns ComSpec / $SHELL directly.
 * services.cjs only touches node builtins at module scope, so it is safe to
 * require here without Electron.
 */
const requireFromTest = createRequire(import.meta.url);
const { resolveShellCommand } = requireFromTest("../../desktop/services.cjs");

const REAL_PLATFORM = process.platform;

function withPlatform(platform, run) {
        Object.defineProperty(process, "platform", { value: platform });
        try {
                run();
        } finally {
                Object.defineProperty(process, "platform", { value: REAL_PLATFORM });
        }
}

afterEach(() => {
        delete process.env.ComSpec;
        delete process.env.SHELL;
});

test('"@shell" resolves to the Windows ComSpec in interactive mode', () => {
        process.env.ComSpec = "C:\\Windows\\system32\\cmd.exe";
        withPlatform("win32", () => {
                assert.deepEqual(resolveShellCommand(["@shell"]), [
                        "C:\\Windows\\system32\\cmd.exe",
                        "/q",
                        "/k",
                ]);
        });
});

test('"@shell" falls back to cmd.exe when ComSpec is unset', () => {
        withPlatform("win32", () => {
                assert.deepEqual(resolveShellCommand(["@shell"]), [
                        "cmd.exe",
                        "/q",
                        "/k",
                ]);
        });
});

test('"@shell" resolves to $SHELL -i on POSIX', () => {
        process.env.SHELL = "/usr/bin/zsh";
        withPlatform("linux", () => {
                assert.deepEqual(resolveShellCommand(["@shell"]), [
                        "/usr/bin/zsh",
                        "-i",
                ]);
        });
});

test('"@shell" falls back to /bin/bash when SHELL is unset', () => {
        withPlatform("linux", () => {
                assert.deepEqual(resolveShellCommand(["@shell"]), [
                        "/bin/bash",
                        "-i",
                ]);
        });
});

test("regular commands pass through untouched", () => {
        assert.equal(resolveShellCommand("echo hi"), "echo hi");
        assert.deepEqual(resolveShellCommand(["git", "status"]), [
                "git",
                "status",
        ]);
});
