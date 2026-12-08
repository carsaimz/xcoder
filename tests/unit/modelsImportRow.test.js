// @vitest-environment happy-dom
/**
 * Regression test for "não vejo nenhum lugar com possibilidade de importar
 * modelos locais": renderImportRow() built the two import buttons and tried
 * to insert them with $filters.after($row) while $filters was still DETACHED
 * (body JSX not assembled yet). Element.after() is a silent no-op on a node
 * without a parentNode, so the buttons never appeared anywhere in the UI.
 *
 * These tests render the real models page (real tag() + happy-dom) and assert
 * the import buttons are actually ATTACHED to the document, then exercise the
 * full device-import flow through the real button click handler.
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

import tag from "html-tag-js";

window.tag = tag;
window.app = document.createElement("div");
window.app.id = "app";
document.body.append(window.app);
document.body.classList.add("no-animation");
window.strings = {};

// html-tag-js "content" get/set + get/getAll helpers on raw elements
if (!("get" in HTMLElement.prototype)) {
        Object.defineProperty(HTMLElement.prototype, "get", {
                value(selector) {
                        return this.querySelector(selector);
                },
                configurable: true,
                writable: true,
        });
}
if (!("getAll" in HTMLElement.prototype)) {
        Object.defineProperty(HTMLElement.prototype, "getAll", {
                value(selector) {
                        return [...this.querySelectorAll(selector)];
                },
                configurable: true,
                writable: true,
        });
}
if (!("content" in HTMLElement.prototype)) {
        Object.defineProperty(HTMLElement.prototype, "content", {
                set($el) {
                        this.textContent = "";
                        const appendAll = (nodes) => {
                                for (const node of [].concat(nodes)) {
                                        if (Array.isArray(node)) appendAll(node);
                                        else if (node instanceof Node) this.appendChild(node);
                                }
                        };
                        appendAll($el);
                },
                get() {
                        const children = [...this.children];
                        return children.length === 0
                                ? null
                                : children.length === 1
                                        ? children[0]
                                        : children;
                },
                configurable: true,
        });
}

const state = vi.hoisted(() => ({
        toasts: [],
        errors: [],
        folders: [],
        picked: null,
        browseError: null,
}));

vi.mock("components/page", () => ({
        default: (title) => {
                const el = document.createElement("div");
                el.dataset.pageTitle = String(title);
                el.hide = () => {};
                // mimic wcPage: assigning body must attach the content to the page
                let $body = null;
                Object.defineProperty(
                        el,
                        "body",
                        {
                                set($el) {
                                        if ($body) $el && el.replaceChild($el, $body);
                                        else if ($el) el.appendChild($el);
                                        $body = $el || $body;
                                },
                                get() {
                                        return $body;
                                },
                                configurable: true,
                        },
                );
                return el;
        },
}));

vi.mock("components/toast", () => ({
        default: (msg) => {
                state.toasts.push(String(msg));
        },
}));

vi.mock("dialogs/confirm", () => ({ default: async () => true }));
vi.mock("dialogs/prompt", () => ({ default: async () => "" }));
vi.mock("dialogs/select", () => ({
        default: async (title, items) => items?.[0]?.value,
}));
vi.mock("dialogs/loader", () => ({
        default: {
                create: async () => ({
                        destroy: () => {},
                        setMessage: () => {},
                }),
                showTitleLoader: () => {},
                removeTitleLoader: () => {},
                show: async () => async () => {},
                hide: async () => {},
        },
}));

vi.mock("lib/actionStack", () => ({
        default: { push: () => {}, remove: () => {} },
}));

vi.mock("lib/ai/customModels", () => ({
        onCustomModelsChanged: () => {},
        removeCustomModel: async () => {},
}));
vi.mock("lib/ai/hfImport", () => ({
        importModelFromLink: async () => ({ entry: { name: "hf", sizeBytes: 0 } }),
}));
vi.mock("lib/ai/localModels", () => ({
        formatBytes: (bytes) => `${Number(bytes) || 0}B`,
        modelsByKind: () => [],
}));
vi.mock("lib/ai/modelDownloads", () => ({
        cancelDownload: () => {},
        deleteLocalModel: async () => {},
        downloadModel: async () => ({ ok: true }),
        isDownloading: () => false,
        isModelDownloaded: async () => false,
        localStorageUsage: async () => ({ bytes: 0, count: 0 }),
}));
vi.mock("lib/ai/modelImport", () => ({
        findModelFolders: async (root) => {
                state.scannedRoot = root;
                return state.folders;
        },
        importModelFromFolder: async () => ({ entry: { name: "meu-modelo" } }),
}));
vi.mock("lib/ai/providers", () => ({ setProviderModel: async () => {} }));
vi.mock("lib/ai/vshell", () => ({ getRoot: () => "file:///workspace" }));
vi.mock("lib/settings", () => ({
        default: {
                value: {},
                uiSettings: {},
                async update() {},
                get(key) {
                        return this.value[key];
                },
                on() {},
                off() {},
        },
}));
vi.mock("pages/fileBrowser", () => ({
        default: async () => {
                if (state.browseError) throw state.browseError;
                return state.picked;
        },
}));
vi.mock("utils/helpers", () => ({
        default: {
                error: (error) => {
                        state.errors.push(String(error?.message || error));
                },
        },
}));

beforeEach(() => {
        state.toasts = [];
        state.errors = [];
        state.folders = [];
        state.picked = null;
        state.browseError = null;
        state.scannedRoot = undefined;
});

async function openModelsPage() {
        // import the page module directly (the "pages/models" barrel renders it
        // through a lazy dynamic import — same end result)
        const { default: modelsPage } = await import("pages/models/models");
        modelsPage();
        // let the async storage render settle
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));
}

function importFilesButton() {
        return [...document.querySelectorAll(".models-import-btn")].find(($btn) =>
                $btn.textContent.includes("Importar arquivos"),
        );
}

describe("models page — import buttons are visible", () => {
        test("renders both import buttons attached to the document", async () => {
                await openModelsPage();

                const rows = document.querySelectorAll(".models-import-row");
                expect(rows.length).toBe(1);
                expect(rows[0].isConnected).toBe(true);
                expect(rows[0].closest(".models-body")).toBeTruthy();

                const buttons = document.querySelectorAll(".models-import-btn");
                expect(buttons.length).toBe(2);
                for (const $btn of buttons) {
                        expect($btn.isConnected).toBe(true);
                        expect($btn.closest(".models-body")).toBeTruthy();
                }
                expect(
                        [...buttons].some(($btn) => $btn.textContent.includes("Importar arquivos")),
                ).toBe(true);
                expect(
                        [...buttons].some(($btn) => $btn.textContent.includes("Baixar via link")),
                ).toBe(true);
        });
});

describe("models page — device import flow", () => {
        test("button opens the file browser, imports the picked folder and toasts", async () => {
                state.picked = { url: "file:///storage/emulated/0/Download/meu-modelo" };
                state.folders = [
                        {
                                name: "meu-modelo",
                                url: "file:///storage/emulated/0/Download/meu-modelo",
                        },
                ];

                await openModelsPage();
                const $btn = importFilesButton();
                expect($btn).toBeTruthy();
                $btn.click();
                await new Promise((resolve) => setTimeout(resolve, 0));
                await new Promise((resolve) => setTimeout(resolve, 0));

                // the browser picked folder was scanned (not the workspace root)
                expect(state.scannedRoot).toBe(state.picked.url);
                // import succeeded end-to-end through the real click handler
                expect(
                        state.toasts.some((msg) => msg.includes("Modelo importado")),
                ).toBe(true);
                expect(state.errors).toEqual([]);
        });

        test("cancelling the browser falls back to the workspace scan", async () => {
                state.browseError = Object.assign(new Error("cancelled"), { code: 0 });
                state.folders = [];

                await openModelsPage();
                importFilesButton().click();
                await new Promise((resolve) => setTimeout(resolve, 0));
                await new Promise((resolve) => setTimeout(resolve, 0));

                expect(state.scannedRoot).toBe("file:///workspace");
                expect(
                        state.toasts.some((msg) => msg.includes("Nenhuma pasta de modelo")),
                ).toBe(true);
        });
});
