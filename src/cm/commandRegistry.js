import fsOperation from "fileSystem";
import * as cmCommands from "@codemirror/commands";
import {
	cursorCharLeft,
	cursorCharRight,
	cursorDocEnd,
	cursorDocStart,
	cursorGroupLeft,
	cursorGroupRight,
	cursorLineDown,
	cursorLineEnd,
	cursorLineStart,
	cursorLineUp,
	cursorMatchingBracket,
	cursorPageDown,
	cursorPageUp,
	deleteCharBackward,
	deleteCharForward,
	deleteGroupBackward,
	deleteGroupForward,
	deleteLineBoundaryForward,
	deleteToLineEnd,
	deleteToLineStart,
	indentLess,
	indentMore,
	indentSelection,
	insertBlankLine,
	insertNewlineAndIndent,
	lineComment,
	lineUncomment,
	redo,
	selectAll,
	selectCharLeft,
	selectCharRight,
	selectDocEnd,
	selectDocStart,
	selectGroupLeft,
	selectGroupRight,
	selectLine,
	selectLineDown,
	selectLineEnd,
	selectLineStart,
	selectLineUp,
	selectMatchingBracket,
	selectPageDown,
	selectPageUp,
	simplifySelection,
	toggleBlockComment,
	toggleLineComment,
	undo,
} from "@codemirror/commands";
import {
	foldCode,
	indentUnit as indentUnitFacet,
	unfoldCode,
} from "@codemirror/language";
import {
	closeLintPanel,
	forceLinting,
	nextDiagnostic,
	openLintPanel,
	previousDiagnostic,
} from "@codemirror/lint";
import {
	LSPPlugin,
	formatDocument as lspFormatDocument,
} from "@codemirror/lsp-client";
import { Compartment, EditorSelection } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import {
	balanceInward,
	balanceOutward,
	decrementNumber1,
	decrementNumber01,
	decrementNumber10,
	emmetConfig,
	enterAbbreviationMode,
	evaluateMath,
	expandAbbreviation,
	goToNextEditPoint,
	goToPreviousEditPoint,
	goToTagPair,
	incrementNumber1,
	incrementNumber01,
	incrementNumber10,
	removeTag,
	selectNextItem,
	selectPreviousItem,
	splitJoinTag,
} from "@emmetio/codemirror6-plugin";
import { focusEditorIfEditable } from "cm/editorReadOnly";
import {
	copyLineDownFoldAware,
	copyLineUpFoldAware,
	deleteLineFoldAware,
	moveLineDownFoldAware,
	moveLineUpFoldAware,
} from "cm/foldAwareLineCommands";
import { foldAllCodeBlocks, unfoldAllCodeBlocks } from "cm/foldingCommands";
import {
	canonicalizeKeyBinding,
	keyBindingsConflict,
	toCodeMirrorKey,
} from "cm/keyBindingUtils";
import {
	clearDiagnosticsEffect,
	clientManager,
	jumpToDeclaration as lspJumpToDeclaration,
	jumpToDefinition as lspJumpToDefinition,
	jumpToImplementation as lspJumpToImplementation,
	jumpToTypeDefinition as lspJumpToTypeDefinition,
	nextSignature as lspNextSignature,
	prevSignature as lspPrevSignature,
	showSignatureHelp as lspShowSignatureHelp,
	renameSymbol as xcoderRenameSymbol,
} from "cm/lsp";
import {
	closeReferencesPanel as xcoderCloseReferencesPanel,
	findAllReferences as xcoderFindAllReferences,
	findAllReferencesInTab as xcoderFindAllReferencesInTab,
} from "cm/lsp/references";
import { showDocumentSymbols } from "components/symbolsPanel";
import toast from "components/toast";
import confirm from "dialogs/confirm";
import prompt from "dialogs/prompt";
import emmetExpandAbbreviation from "emmet";
import actions from "handlers/quickTools";
import keyBindings, {
	APP_KEY_BINDING_NAMES,
	CODEMIRROR_COMMAND_NAMES,
} from "lib/keyBindings";
import settings from "lib/settings";
import Url from "utils/Url";

const commandKeymapCompartment = new Compartment();

/**
 * @typedef {import("@codemirror/view").EditorView} EditorView
 */

/**
 * @typedef {{
 *  name: string;
 *  description?: string;
 *  readOnly?: boolean;
 *  run: (view?: EditorView | null) => boolean | void;
 *  requiresView?: boolean;
 *  defaultDescription?: string;
 *  defaultKey?: string | null;
 *  key?: string | null;
 * }} CommandEntry
 */

/** @type {Map<string, CommandEntry>} */
const commandMap = new Map();

/** @type {Record<string, any>} */
let resolvedKeyBindings = keyBindings;

/** @type {Record<string, any>} */
let cachedResolvedKeyBindings = {};

/** @type {Record<string, any>} */
let cachedEffectiveKeyBindings = {};

/** @type {{key: string, command: string, shadowedBy: string}[]} */
let cachedKeyBindingConflicts = [];

let resolvedKeyBindingsVersion = 0;

/** @type {import("@codemirror/view").KeyBinding[]} */
let cachedKeymap = [];

/** @type {Set<EditorView>} */
const commandViews = new Set();

const CODEMIRROR_COMMAND_ENTRIES = Object.entries(cmCommands).filter(
	([name, value]) =>
		typeof value === "function" && CODEMIRROR_COMMAND_NAMES.has(name),
);

const CODEMIRROR_COMMAND_MAP = new Map(
	CODEMIRROR_COMMAND_ENTRIES.map(([name, fn]) => [name, fn]),
);

const EMMET_COMMANDS = [
	[
		"emmet.expandAbbreviation",
		"Expand Emmet abbreviation",
		expandAbbreviation,
		"Mod-e",
	],
	[
		"emmet.wrapWithAbbreviation",
		"Wrap selection with Emmet abbreviation",
		null,
		null,
	],
	[
		"emmet.balanceInward",
		"Emmet: balance inward",
		balanceInward,
		"Mod-Shift-.",
	],
	[
		"emmet.balanceOutward",
		"Emmet: balance outward",
		balanceOutward,
		"Mod-Shift-,",
	],
	["emmet.selectNextItem", "Emmet: select next item", selectNextItem, null],
	[
		"emmet.selectPreviousItem",
		"Emmet: select previous item",
		selectPreviousItem,
		null,
	],
	[
		"emmet.incrementNumber1",
		"Emmet: increment number by 1",
		incrementNumber1,
		null,
	],
	[
		"emmet.incrementNumber10",
		"Emmet: increment number by 10",
		incrementNumber10,
		null,
	],
	[
		"emmet.incrementNumber01",
		"Emmet: increment number by 0.1",
		incrementNumber01,
		null,
	],
	[
		"emmet.decrementNumber1",
		"Emmet: decrement number by 1",
		decrementNumber1,
		null,
	],
	[
		"emmet.decrementNumber10",
		"Emmet: decrement number by 10",
		decrementNumber10,
		null,
	],
	[
		"emmet.decrementNumber01",
		"Emmet: decrement number by 0.1",
		decrementNumber01,
		null,
	],
	["emmet.evaluateMath", "Emmet: evaluate math expression", evaluateMath, null],
	[
		"emmet.goToNextEditPoint",
		"Emmet: go to next edit point",
		goToNextEditPoint,
		null,
	],
	[
		"emmet.goToPreviousEditPoint",
		"Emmet: go to previous edit point",
		goToPreviousEditPoint,
		null,
	],
	["emmet.goToTagPair", "Emmet: go to matching tag", goToTagPair, null],
	["emmet.removeTag", "Emmet: remove tag", removeTag, null],
	["emmet.splitJoinTag", "Emmet: split/join tag", splitJoinTag, null],
	[
		"emmet.enterAbbreviationMode",
		"Emmet: enter abbreviation mode",
		enterAbbreviationMode,
		null,
	],
];

registerCoreCommands();
registerEmmetCommands();
registerTaskRunnerCommands();
registerLspCommands();
registerLintCommands();
registerEditorActionsCommands();
registerCommandsFromKeyBindings();
rebuildKeymap();

/**
 * Desktop-editor line/file actions (VS Code parity batch).
 * Sort lines, case transforms, whitespace cleanup, word wrap toggle,
 * copy path and revert file — all reachable from the command palette
 * (labels via "cmd:<name>" lang keys) and bindable in the keybindings
 * editor.
 */
function registerEditorActionsCommands() {
	/** Applies a text transform to each selected line range. */
	function mapSelectedLines(view, transform) {
		const { state } = view;
		const changes = [];
		const seen = new Set();
		for (const range of state.selection.ranges) {
			const fromLine = state.doc.lineAt(range.from);
			const toLine = state.doc.lineAt(range.to);
			for (let n = fromLine.number; n <= toLine.number; n++) {
				if (seen.has(n)) continue;
				seen.add(n);
				const line = state.doc.line(n);
				const next = transform(line.text);
				if (next !== line.text) {
					changes.push({ from: line.from, to: line.to, insert: next });
				}
			}
		}
		if (!changes.length) return false;
		view.dispatch({ changes });
		return true;
	}

	addCommand({
		name: "sortLinesAsc",
		description: "Sort lines ascending",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			const { state } = resolvedView;
			const range = state.selection.main;
			const fromLine = state.doc.lineAt(range.from);
			const toLine = state.doc.lineAt(range.to);
			const lines = [];
			for (let n = fromLine.number; n <= toLine.number; n++) {
				lines.push(state.doc.line(n).text);
			}
			if (lines.length < 2) return false;
			lines.sort((a, b) => a.localeCompare(b));
			resolvedView.dispatch({
				changes: {
					from: fromLine.from,
					to: toLine.to,
					insert: lines.join("\n"),
				},
			});
			return true;
		},
	});
	addCommand({
		name: "sortLinesDesc",
		description: "Sort lines descending",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			const { state } = resolvedView;
			const range = state.selection.main;
			const fromLine = state.doc.lineAt(range.from);
			const toLine = state.doc.lineAt(range.to);
			const lines = [];
			for (let n = fromLine.number; n <= toLine.number; n++) {
				lines.push(state.doc.line(n).text);
			}
			if (lines.length < 2) return false;
			lines.sort((a, b) => b.localeCompare(a));
			resolvedView.dispatch({
				changes: {
					from: fromLine.from,
					to: toLine.to,
					insert: lines.join("\n"),
				},
			});
			return true;
		},
	});
	addCommand({
		name: "sortLinesCaseInsensitive",
		description: "Sort lines (case insensitive)",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			const { state } = resolvedView;
			const range = state.selection.main;
			const fromLine = state.doc.lineAt(range.from);
			const toLine = state.doc.lineAt(range.to);
			const lines = [];
			for (let n = fromLine.number; n <= toLine.number; n++) {
				lines.push(state.doc.line(n).text);
			}
			if (lines.length < 2) return false;
			lines.sort((a, b) =>
				a.localeCompare(b, undefined, { sensitivity: "base" }),
			);
			resolvedView.dispatch({
				changes: {
					from: fromLine.from,
					to: toLine.to,
					insert: lines.join("\n"),
				},
			});
			return true;
		},
	});
	addCommand({
		name: "reverseLines",
		description: "Reverse line order",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			const { state } = resolvedView;
			const range = state.selection.main;
			const fromLine = state.doc.lineAt(range.from);
			const toLine = state.doc.lineAt(range.to);
			const lines = [];
			for (let n = fromLine.number; n <= toLine.number; n++) {
				lines.push(state.doc.line(n).text);
			}
			if (lines.length < 2) return false;
			resolvedView.dispatch({
				changes: {
					from: fromLine.from,
					to: toLine.to,
					insert: lines.reverse().join("\n"),
				},
			});
			return true;
		},
	});
	addCommand({
		name: "deleteDuplicateLines",
		description: "Delete duplicate lines",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			const { state } = resolvedView;
			const range = state.selection.main;
			const fromLine = state.doc.lineAt(range.from);
			const toLine = state.doc.lineAt(range.to);
			const seen = new Set();
			const kept = [];
			let removed = 0;
			for (let n = fromLine.number; n <= toLine.number; n++) {
				const text = state.doc.line(n).text;
				if (seen.has(text)) {
					removed++;
					continue;
				}
				seen.add(text);
				kept.push(text);
			}
			if (!removed) return false;
			resolvedView.dispatch({
				changes: {
					from: fromLine.from,
					to: toLine.to,
					insert: kept.join("\n"),
				},
			});
			return true;
		},
	});
	addCommand({
		name: "transformUppercase",
		description: "Transform to uppercase",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return mapSelectedLines(resolvedView, (text) => text.toUpperCase());
		},
	});
	addCommand({
		name: "transformLowercase",
		description: "Transform to lowercase",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return mapSelectedLines(resolvedView, (text) => text.toLowerCase());
		},
	});
	addCommand({
		name: "trimTrailingWhitespace",
		description: "Trim trailing whitespace",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			const { state } = resolvedView;
			const changes = [];
			// whole document when the selection is empty (VS Code behavior),
			// otherwise only the selected lines
			const empty = state.selection.main.empty;
			const first = empty
				? 1
				: state.doc.lineAt(state.selection.main.from).number;
			const last = empty
				? state.doc.lines
				: state.doc.lineAt(state.selection.main.to).number;
			for (let n = first; n <= last; n++) {
				const line = state.doc.line(n);
				const stripped = line.text.replace(/[ \t]+$/, "");
				if (stripped !== line.text) {
					changes.push({ from: line.from, to: line.to, insert: stripped });
				}
			}
			if (!changes.length) return false;
			resolvedView.dispatch({ changes });
			return true;
		},
	});
	addCommand({
		name: "toggleWordWrap",
		description: "Toggle word wrap",
		readOnly: true,
		requiresView: false,
		run() {
			const next = !settings.value.textWrap;
			settings.update({ textWrap: next }, false);
			toast(
				(window.strings?.["word wrap"] || "Word wrap") +
					": " +
					(next ? window.strings?.on || "on" : window.strings?.off || "off"),
			);
			return true;
		},
	});
	addCommand({
		name: "copyActivePath",
		description: "Copy file path",
		readOnly: true,
		requiresView: false,
		run() {
			const file = editorManager?.activeFile;
			if (!file?.uri) return false;
			cordova.plugins.clipboard.copy(Url.parse(file.uri).pathname || file.uri);
			toast(window.strings?.["path copied"] || "Path copied");
			return true;
		},
	});
	addCommand({
		name: "revertActiveFile",
		description: "Revert file (discard unsaved changes)",
		readOnly: false,
		requiresView: false,
		async run() {
			const file = editorManager?.activeFile;
			if (file?.type !== "editor" || !file?.uri || file.readOnly) return false;
			const ok = await confirm(
				window.strings?.["revert file"] || "Revert file",
				window.strings?.["revert file warning"] ||
					"Discard unsaved changes and reload the file from disk?",
			);
			if (!ok) return true;
			const diskText = await fsOperation(file.uri).readFile(file.encoding);
			file.session.setValue(String(diskText));
			file.isUnsaved = false;
			toast(window.strings?.["file reverted"] || "File reverted");
			return true;
		},
	});
}

function registerCoreCommands() {
	addCommand({
		name: "focusEditor",
		description: "Focus editor",
		readOnly: true,
		requiresView: false,
		run(view) {
			const resolvedView = resolveView(view);
			if (resolvedView) focusEditorIfEditable(resolvedView);
			return true;
		},
	});
	addCommand({
		name: "findFile",
		description: "Find file in workspace",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("find-file");
			return true;
		},
	});
	addCommand({
		name: "openDiff",
		description: "Compare two files (visual diff editor)",
		readOnly: true,
		requiresView: false,
		run() {
			import("pages/tools/diff")
				.then((mod) => mod.openDiffPage())
				.catch((error) => console.error(error));
			return true;
		},
	});
	addCommand({
		name: "closeCurrentTab",
		description: "Close current tab",
		readOnly: false,
		requiresView: false,
		run() {
			xcoder.exec("close-current-tab");
			return true;
		},
	});
	addCommand({
		name: "newPane",
		description: "Create new editor pane",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("new-pane");
			return true;
		},
	});
	addCommand({
		name: "moveTabToNewPane",
		description: "Move current tab to new pane",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("move-tab-to-new-pane");
			return true;
		},
	});
	addCommand({
		name: "closePane",
		description: "Close active editor pane",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("close-pane");
			return true;
		},
	});
	addCommand({
		name: "focusNextPane",
		description: "Focus next editor pane",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("focus-next-pane");
			return true;
		},
	});
	addCommand({
		name: "focusPreviousPane",
		description: "Focus previous editor pane",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("focus-previous-pane");
			return true;
		},
	});
	addCommand({
		name: "closeAllTabs",
		description: "Close all tabs",
		readOnly: false,
		requiresView: false,
		run() {
			xcoder.exec("close-all-tabs");
			return true;
		},
	});
	addCommand({
		name: "togglePinnedTab",
		description: "Pin or unpin current tab",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("toggle-pin-tab");
			return true;
		},
	});
	addCommand({
		name: "newFile",
		description: "Create new file",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("new-file");
			return true;
		},
	});
	addCommand({
		name: "openFile",
		description: "Open a file",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("open-file");
			return true;
		},
	});
	addCommand({
		name: "openFolder",
		description: "Open a folder",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("open-folder");
			return true;
		},
	});
	addCommand({
		name: "saveFile",
		description: "Save current file",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("save");
			return true;
		},
	});
	addCommand({
		name: "saveFileAs",
		description: "Save as current file",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("save-as");
			return true;
		},
	});
	addCommand({
		name: "saveAllChanges",
		description: "Save all changes",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("save-all-changes");
			return true;
		},
	});
	addCommand({
		name: "nextFile",
		description: "Open next file tab",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("next-file");
			return true;
		},
	});
	addCommand({
		name: "prevFile",
		description: "Open previous file tab",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("prev-file");
			return true;
		},
	});
	addCommand({
		name: "nextFileHistory",
		description: "Open next file tab from history",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("next-file-history");
			return true;
		},
	});
	addCommand({
		name: "prevFileHistory",
		description: "Open previous file tab from history",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("prev-file-history");
			return true;
		},
	});
	addCommand({
		name: "showSettingsMenu",
		description: "Show settings menu",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("open", "settings");
			return true;
		},
	});
	addCommand({
		name: "renameFile",
		description: "Rename active file",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("rename");
			return true;
		},
	});
	addCommand({
		name: "run",
		description: "Preview HTML and MarkDown",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("run");
			return true;
		},
	});
	addCommand({
		name: "openInAppBrowser",
		description: "Open In-App Browser",
		readOnly: true,
		requiresView: false,
		run: openInAppBrowserCommand,
	});
	addCommand({
		name: "toggleFullscreen",
		description: "Toggle full screen mode",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("toggle-fullscreen");
			return true;
		},
	});
	addCommand({
		name: "toggleSidebar",
		description: "Toggle sidebar",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("toggle-sidebar");
			return true;
		},
	});
	addCommand({
		name: "toggleMenu",
		description: "Toggle main menu",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("toggle-menu");
			return true;
		},
	});
	addCommand({
		name: "toggleEditMenu",
		description: "Toggle edit menu",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("toggle-editmenu");
			return true;
		},
	});
	addCommand({
		name: "selectall",
		description: "Select all",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return selectAll(resolvedView);
		},
	});
	addCommand({
		name: "gotoline",
		description: "Go to line...",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("goto");
			return true;
		},
	});
	addCommand({
		name: "find",
		description: "Find",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("find");
			return true;
		},
	});
	addCommand({
		name: "copy",
		description: "Copy",
		readOnly: true,
		requiresView: true,
		run: copyCommand,
	});
	addCommand({
		name: "cut",
		description: "Cut",
		readOnly: false,
		requiresView: true,
		run: cutCommand,
	});
	addCommand({
		name: "paste",
		description: "Paste",
		readOnly: false,
		requiresView: true,
		run: pasteCommand,
	});

	addCommand({
		name: "share",
		description: "Share",
		readOnly: true,
		requiresView: true,
		run: shareCommand,
	});
	addCommand({
		name: "problems",
		description: "Show errors and warnings",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("open", "problems");
			return true;
		},
	});
	addCommand({
		name: "replace",
		description: "Replace",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("replace");
			return true;
		},
	});
	addCommand({
		name: "openCommandPalette",
		description: "Open command palette",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("command-palette");
			return true;
		},
	});
	addCommand({
		name: "modeSelect",
		description: "Change language mode...",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("syntax");
			return true;
		},
	});
	addCommand({
		name: "toggleQuickTools",
		description: "Toggle quick tools",
		readOnly: true,
		requiresView: false,
		run() {
			actions("toggle");
			return true;
		},
	});
	addCommand({
		name: "selectWord",
		description: "Select current word",
		readOnly: false,
		requiresView: true,
		run: selectWordCommand,
	});
	addCommand({
		name: "openLogFile",
		description: "Open Log File",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("open-log-file");
			return true;
		},
	});
	addCommand({
		name: "increaseUiZoom",
		description: "Increase UI zoom",
		readOnly: true,
		requiresView: false,
		run: () => adjustUiZoom(10),
	});
	addCommand({
		name: "decreaseUiZoom",
		description: "Decrease UI zoom",
		readOnly: true,
		requiresView: false,
		run: () => adjustUiZoom(-10),
	});
	addCommand({
		name: "increaseFontSize",
		description: "Increase editor font size",
		readOnly: true,
		requiresView: false,
		run: () => adjustFontSize(1),
	});
	addCommand({
		name: "decreaseFontSize",
		description: "Decrease editor font size",
		readOnly: true,
		requiresView: false,
		run: () => adjustFontSize(-1),
	});
	addCommand({
		name: "openPluginsPage",
		description: "Open Plugins Page",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("open", "plugins");
			return true;
		},
	});
	addCommand({
		name: "openFileExplorer",
		description: "File Explorer",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("open", "file_browser");
			return true;
		},
	});
	addCommand({
		name: "copyDeviceInfo",
		description: "Copy Device info",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("copy-device-info");
			return true;
		},
	});
	addCommand({
		name: "changeAppTheme",
		description: "Change App Theme",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("change-app-theme");
			return true;
		},
	});
	addCommand({
		name: "changeEditorTheme",
		description: "Change Editor Theme",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("change-editor-theme");
			return true;
		},
	});
	addCommand({
		name: "openTerminal",
		description: "Open Terminal",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("new-terminal");
			return true;
		},
	});
	addCommand({
		name: "xcoder:showWelcome",
		description: "Show Welcome",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("welcome");
			return true;
		},
	});
	addCommand({
		name: "run-tests",
		description: "Run Tests",
		key: "Ctrl-Shift-T",
		readOnly: true,
		requiresView: false,
		run() {
			xcoder.exec("run-tests");
			return true;
		},
	});
	addCommand({
		name: "dev:openInspector",
		description: "Open Inspector",
		run() {
			xcoder.exec("open-inspector");
			return true;
		},
		readOnly: true,
		requiresView: false,
	});
	addCommand({
		name: "dev:toggleDevTools",
		description: "Toggle Developer Tools",
		run() {
			xcoder.exec("toggle-inspector");
			return true;
		},
		readOnly: true,
		requiresView: false,
		key: "Ctrl-Shift-I",
	});

	// Additional editor-centric helpers mapped to CodeMirror primitives that have existing key bindings in defaults.
	addCommand({
		name: "duplicateSelection",
		description: "Duplicate selection",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return copyLineDownFoldAware(resolvedView);
		},
	});
	addCommand({
		name: "copylinesdown",
		description: "Copy lines down",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return copyLineDownFoldAware(resolvedView);
		},
	});
	addCommand({
		name: "copylinesup",
		description: "Copy lines up",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return copyLineUpFoldAware(resolvedView);
		},
	});
	addCommand({
		name: "movelinesdown",
		description: "Move lines down",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return moveLineDownFoldAware(resolvedView);
		},
	});
	addCommand({
		name: "movelinesup",
		description: "Move lines up",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return moveLineUpFoldAware(resolvedView);
		},
	});
	addCommand({
		name: "removeline",
		description: "Remove line",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return deleteLineFoldAware(resolvedView);
		},
	});
	addCommand({
		name: "insertlineafter",
		description: "Insert line after",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return insertBlankLine(resolvedView);
		},
	});
	addCommand({
		name: "selectline",
		description: "Select line",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return selectLine(resolvedView);
		},
	});
	addCommand({
		name: "selectlinesdown",
		description: "Select line down",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return selectLineDown(resolvedView);
		},
	});
	addCommand({
		name: "selectlinesup",
		description: "Select line up",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return selectLineUp(resolvedView);
		},
	});
	addCommand({
		name: "selectlinestart",
		description: "Select line start",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return selectLineStart(resolvedView);
		},
	});
	addCommand({
		name: "selectlineend",
		description: "Select line end",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return selectLineEnd(resolvedView);
		},
	});
	addCommand({
		name: "indent",
		description: "Indent",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			const { state } = resolvedView;
			const hasSelection = state.selection.ranges.some((range) => !range.empty);
			if (hasSelection) {
				return indentMore(resolvedView);
			}
			const indentString =
				state.facet(indentUnitFacet) ||
				(settings?.value?.softTab
					? " ".repeat(Math.max(1, Number(settings?.value?.tabSize) || 2))
					: "\t");
			const insert = indentString && indentString.length ? indentString : "\t";
			resolvedView.dispatch(
				state.changeByRange((range) => ({
					changes: { from: range.from, to: range.to, insert },
					range: EditorSelection.cursor(range.from + insert.length),
				})),
			);
			return true;
		},
	});
	addCommand({
		name: "outdent",
		description: "Outdent",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return indentLess(resolvedView);
		},
	});
	addCommand({
		name: "indentselection",
		description: "Indent selection",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return indentSelection(resolvedView);
		},
	});
	addCommand({
		name: "newline",
		description: "Insert newline",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return insertNewlineAndIndent(resolvedView);
		},
	});
	addCommand({
		name: "joinlines",
		description: "Join lines",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return deleteLineBoundaryForward(resolvedView);
		},
	});
	addCommand({
		name: "deletetolinestart",
		description: "Delete to line start",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return deleteToLineStart(resolvedView);
		},
	});
	addCommand({
		name: "deletetolineend",
		description: "Delete to line end",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return deleteToLineEnd(resolvedView);
		},
	});
	addCommand({
		name: "togglecomment",
		description: "Toggle comment",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return toggleLineComment(resolvedView);
		},
	});
	addCommand({
		name: "comment",
		description: "Add line comment",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return lineComment(resolvedView);
		},
	});
	addCommand({
		name: "uncomment",
		description: "Remove line comment",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return lineUncomment(resolvedView);
		},
	});
	addCommand({
		name: "toggleBlockComment",
		description: "Toggle block comment",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return toggleBlockComment(resolvedView);
		},
	});
	addCommand({
		name: "undo",
		description: "Undo",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return undo(resolvedView);
		},
	});
	addCommand({
		name: "redo",
		description: "Redo",
		readOnly: false,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return redo(resolvedView);
		},
	});
	addCommand({
		name: "simplifySelection",
		description: "Simplify selection",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return simplifySelection(resolvedView);
		},
	});
	addCommand({
		name: "foldCode",
		description: "Fold the Lines that are selected (if possible)",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return foldCode(resolvedView);
		},
	});
	addCommand({
		name: "unfoldCode",
		description: "Unfold folded ranges on selected lines.",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return unfoldCode(resolvedView);
		},
	});
	addCommand({
		name: "foldAll",
		description:
			"Fold all - top-level ranges usually depends on the syntax tree. It may not work reliably if the document isn't fully parsed (e.g., just initialized or too large to parse completely)",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return foldAllCodeBlocks(resolvedView);
		},
	});
	addCommand({
		name: "unfoldAll",
		description: "Unfold all folded code.",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return unfoldAllCodeBlocks(resolvedView);
		},
	});
}

/**
 * Emmet commands (full VS Code port). Descriptions are translatable
 * through the "cmd:<name>" lang keys. Every command no-ops (returns
 * false) when Emmet is disabled in settings or outside an editor view.
 */

function registerEmmetCommands() {
	for (const [name, description, command, key] of EMMET_COMMANDS) {
		addCommand({
			name,
			description,
			key: key ?? null,
			readOnly: false,
			requiresView: true,
			run(view) {
				if (appSettings.value?.useEmmet === false) return false;
				const resolvedView = resolveView(view);
				if (!resolvedView) return false;
				if (!command) return runEmmetSpecialCommand(name, resolvedView);
				return command(resolvedView) !== false;
			},
		});
	}
}

function runEmmetSpecialCommand(name, view) {
	if (name === "emmet.wrapWithAbbreviation") {
		return wrapWithEmmetCommand(view);
	}
	return false;
}

/** Base indent ("\\s*") of the line at pos. */
function lineBaseIndent(state, pos) {
	const line = state.doc.lineAt(pos);
	const match = /^\s*/.exec(line.text);
	return match ? match[0] : "";
}

/**
 * Wrap-with-abbreviation command: prompts for an abbreviation and wraps
 * the selection (or the current line) with the expanded output. Complements
 * the tracker's own interactive wrap keybinding so the feature is reachable
 * from the palette and the keybindings editor.
 */
async function wrapWithEmmetCommand(view) {
	const resolvedView = resolveView(view);
	if (!resolvedView) return false;
	const state = resolvedView.state;
	const syntax = state.facet(emmetConfig)?.syntax || "html";
	const selection = state.selection.main;
	let from = selection.from;
	let to = selection.to;
	if (selection.empty) {
		const line = state.doc.lineAt(from);
		from = line.from;
		to = line.to;
	}
	const baseIndent = lineBaseIndent(state, from);
	const text = state.sliceDoc(from, to);
	const lines = text
		.split("\n")
		.map((line) =>
			baseIndent && line.startsWith(baseIndent)
				? line.slice(baseIndent.length)
				: line,
		);

	const abbr = await prompt(
		window.strings?.["wrap with abbreviation"] || "Wrap with abbreviation",
		"div",
		"text",
		{ capitalize: false },
	);
	if (!abbr) return false;

	/** @type {string} */
	let output;
	try {
		output = emmetExpandAbbreviation(abbr, {
			syntax,
			text: lines,
			options: {
				"output.indent": baseIndent,
				"output.newline": "\n",
			},
		});
	} catch (error) {
		toast(`Emmet: ${error?.message || error}`);
		return false;
	}

	resolvedView.dispatch({
		changes: { from, to, insert: output },
		selection: { anchor: from + output.length },
		scrollIntoView: true,
	});
	return true;
}

/** Task runner (npm scripts) commands, backed by the Tasks sidebar app. */
function registerTaskRunnerCommands() {
	addCommand({
		name: "runNpmTask",
		description: "Run an npm script from package.json",
		readOnly: true,
		requiresView: false,
		run() {
			import("sidebarApps/tasks")
				.then((mod) => mod.runNpmTaskDialog())
				.catch((error) => console.error(error));
			return true;
		},
	});
	addCommand({
		name: "stopRunningTask",
		description: "Stop the running npm task",
		readOnly: true,
		requiresView: false,
		run() {
			import("sidebarApps/tasks")
				.then((mod) => mod.stopActiveNpmTask())
				.catch((error) => console.error(error));
			return true;
		},
	});
}

function registerLspCommands() {
	addCommand({
		name: "formatDocument",
		description: "Format document (Language Server)",
		readOnly: false,
		requiresView: true,
		run: runLspCommand(lspFormatDocument),
	});
	addCommand({
		name: "renameSymbol",
		description: "Rename symbol (Language Server)",
		readOnly: false,
		requiresView: true,
		run: runLspCommand(xcoderRenameSymbol),
	});
	addCommand({
		name: "showSignatureHelp",
		description: "Show signature help",
		readOnly: true,
		requiresView: true,
		run: runLspCommand(lspShowSignatureHelp),
	});
	addCommand({
		name: "nextSignature",
		description: "Next signature",
		readOnly: true,
		requiresView: true,
		run: runLspCommand(lspNextSignature, { silentOnMissing: true }),
	});
	addCommand({
		name: "prevSignature",
		description: "Previous signature",
		readOnly: true,
		requiresView: true,
		run: runLspCommand(lspPrevSignature, { silentOnMissing: true }),
	});
	addCommand({
		name: "jumpToDefinition",
		description: "Go to definition (Language Server)",
		readOnly: true,
		requiresView: true,
		run: runLspCommand(lspJumpToDefinition),
	});
	addCommand({
		name: "jumpToDeclaration",
		description: "Go to declaration (Language Server)",
		readOnly: true,
		requiresView: true,
		run: runLspCommand(lspJumpToDeclaration),
	});
	addCommand({
		name: "jumpToTypeDefinition",
		description: "Go to type definition (Language Server)",
		readOnly: true,
		requiresView: true,
		run: runLspCommand(lspJumpToTypeDefinition),
	});
	addCommand({
		name: "jumpToImplementation",
		description: "Go to implementation (Language Server)",
		readOnly: true,
		requiresView: true,
		run: runLspCommand(lspJumpToImplementation),
	});
	addCommand({
		name: "findReferences",
		description: "Find all references (Language Server)",
		readOnly: true,
		requiresView: true,
		async run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			const plugin = LSPPlugin.get(resolvedView);
			if (!plugin) {
				notifyLspUnavailable();
				return false;
			}
			return xcoderFindAllReferences(resolvedView);
		},
	});
	addCommand({
		name: "closeReferencePanel",
		description: "Close references panel",
		readOnly: true,
		requiresView: false,
		run() {
			return xcoderCloseReferencesPanel();
		},
	});
	addCommand({
		name: "findReferencesInTab",
		description: "Find all references in new tab (Language Server)",
		readOnly: true,
		requiresView: true,
		async run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			const plugin = LSPPlugin.get(resolvedView);
			if (!plugin) {
				notifyLspUnavailable();
				return false;
			}
			return xcoderFindAllReferencesInTab(resolvedView);
		},
	});
	addCommand({
		name: "restartAllLspServers",
		description: "Restart all running LSP servers",
		readOnly: true,
		requiresView: false,
		async run() {
			const activeClients = clientManager.getActiveClients();
			if (!activeClients.length) {
				toast("No LSP servers are currently running");
				return true;
			}
			const count = activeClients.length;
			toast(`Restarting ${count} LSP server${count > 1 ? "s" : ""}...`);

			// Dispose all clients (also clears diagnostics)
			await clientManager.dispose();

			// Trigger reconnect for active file
			editorManager?.restartLsp?.();
			return true;
		},
	});
	addCommand({
		name: "stopAllLspServers",
		description: "Stop all running LSP servers",
		readOnly: true,
		requiresView: false,
		async run() {
			const activeClients = clientManager.getActiveClients();
			if (!activeClients.length) {
				toast("No LSP servers are currently running");
				return true;
			}
			const count = activeClients.length;

			// Dispose all clients
			await clientManager.dispose();
			toast(`Stopped ${count} LSP server${count > 1 ? "s" : ""}`);
			return true;
		},
	});
	addCommand({
		name: "documentSymbols",
		description: "Go to Symbol in Document...",
		readOnly: true,
		requiresView: true,
		async run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return showDocumentSymbols(resolvedView);
		},
	});
}

function registerLintCommands() {
	addCommand({
		name: "openLintPanel",
		description: "Open lint panel",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return openLintPanel(resolvedView);
		},
	});
	addCommand({
		name: "closeLintPanel",
		description: "Close lint panel",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return closeLintPanel(resolvedView);
		},
	});
	addCommand({
		name: "nextDiagnostic",
		description: "Go to next diagnostic",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return nextDiagnostic(resolvedView);
		},
	});
	addCommand({
		name: "previousDiagnostic",
		description: "Go to previous diagnostic",
		readOnly: true,
		requiresView: true,
		run(view) {
			const resolvedView = resolveView(view);
			if (!resolvedView) return false;
			return previousDiagnostic(resolvedView);
		},
	});
}

function registerCommandsFromKeyBindings() {
	Object.entries(keyBindings).forEach(([name, binding]) => {
		if (commandMap.has(name)) return;
		const description = binding?.description || humanizeCommandName(name);
		const readOnly = binding?.readOnly ?? false;
		const requiresView = !!binding?.editorOnly;
		const commandFn = CODEMIRROR_COMMAND_MAP.get(name);

		if (binding?.action) {
			addCommand({
				name,
				description,
				readOnly,
				requiresView,
				run(view) {
					try {
						if (requiresView) {
							const resolvedView = resolveView(view);
							if (!resolvedView) return false;
						}
						xcoder.exec(binding.action);
						return true;
					} catch (error) {
						console.error(`Failed to execute action ${binding.action}`, error);
						return false;
					}
				},
			});
			return;
		}

		if (commandFn) {
			addCommand({
				name,
				description,
				readOnly,
				requiresView: true,
				run(view) {
					const resolvedView = resolveView(view);
					if (!resolvedView) return false;
					return commandFn(resolvedView);
				},
			});
		}
	});
}

function addCommand(entry) {
	const command = {
		...entry,
		defaultDescription: entry.description || entry.name,
		defaultKey: entry.key ?? null,
		key: entry.key ?? null,
	};
	commandMap.set(entry.name, command);
}

function resolveView(view) {
	return view || editorManager?.editor || null;
}

function notifyLspUnavailable() {
	toast?.("Language server not available");
}

function runLspCommand(commandFn, options = {}) {
	return (view) => {
		const resolvedView = resolveView(view);
		if (!resolvedView) return false;
		const plugin = LSPPlugin.get(resolvedView);
		if (!plugin) {
			if (!options?.silentOnMissing) {
				notifyLspUnavailable();
			}
			return false;
		}
		const result = commandFn(resolvedView);
		return result !== false;
	};
}

function humanizeCommandName(name) {
	return name
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/_/g, " ")
		.replace(/^./, (char) => char.toUpperCase());
}

function copyCommand(view) {
	const resolvedView = resolveView(view);
	if (!resolvedView) return false;
	const { state } = resolvedView;
	const texts = state.selection.ranges.map((range) => {
		if (range.empty) {
			const line = state.doc.lineAt(range.head);
			return state.doc.sliceString(line.from, line.to);
		}
		return state.doc.sliceString(range.from, range.to);
	});
	const textToCopy = texts.join("\n");
	cordova.plugins.clipboard.copy(textToCopy);
	return true;
}

function cutCommand(view) {
	const resolvedView = resolveView(view);
	if (!resolvedView) return false;
	const { state } = resolvedView;
	const ranges = state.selection.ranges;
	const segments = [];
	let changes = [];
	ranges.forEach((range) => {
		if (range.empty) {
			const line = state.doc.lineAt(range.head);
			segments.push(state.doc.sliceString(line.from, line.to));
			changes.push({ from: line.from, to: line.to, insert: "" });
			return;
		}
		segments.push(state.doc.sliceString(range.from, range.to));
		changes.push({ from: range.from, to: range.to, insert: "" });
	});
	cordova.plugins.clipboard.copy(segments.join("\n"));
	resolvedView.dispatch({
		changes,
		selection: EditorSelection.single(
			changes[0]?.from ?? state.selection.main.from,
		),
	});
	return true;
}

function pasteCommand(view) {
	const resolvedView = resolveView(view);
	if (!resolvedView) return false;
	cordova.plugins.clipboard.paste((text = "") => {
		// replaceSelection measures the inserted text after line-ending
		// normalization, so CRLF clipboard text can't push the cursor past
		// the end of the document.
		resolvedView.dispatch(resolvedView.state.replaceSelection(String(text)), {
			userEvent: "input.paste",
		});
	});
	return true;
}

function shareCommand(view) {
	const resolvedView = resolveView(view);
	if (!resolvedView) return false;

	const { state } = resolvedView;
	const ranges = state.selection.ranges;
	const segments = [];

	ranges.forEach((range) => {
		if (range.empty) {
			const line = state.doc.lineAt(range.head);
			segments.push(state.doc.sliceString(line.from, line.to));
			return;
		}

		segments.push(state.doc.sliceString(range.from, range.to));
	});

	const textToShare = segments.join("\n");

	system.shareText(textToShare, console.log, console.error);

	return true;
}

function selectWordCommand(view) {
	const resolvedView = resolveView(view);
	if (!resolvedView) return false;
	const { state } = resolvedView;
	const ranges = state.selection.ranges.map((range) => {
		const word = state.wordAt(range.head);
		if (word) return EditorSelection.range(word.from, word.to);
		const line = state.doc.lineAt(range.head);
		return EditorSelection.range(line.from, line.to);
	});
	resolvedView.dispatch({
		selection: EditorSelection.create(ranges, state.selection.mainIndex),
	});
	return true;
}

async function openInAppBrowserCommand() {
	const url = await prompt("Enter url", "", "url", {
		placeholder: "http://",
		match: /^https?:\/\/.+/,
	});
	if (url) xcoder.exec("open-inapp-browser", url);
	return true;
}

function adjustFontSize(delta) {
	const current = settings?.value?.fontSize || "12px";
	const numeric = Number.parseInt(current, 10) || 12;
	const next = Math.min(72, Math.max(6, numeric + delta));
	settings.value.fontSize = `${next}px`;
	settings.update(false);
	return true;
}

function adjustUiZoom(delta) {
	const current = Number(settings?.value?.uiZoom) || 100;
	const next = Math.min(160, Math.max(70, current + delta));
	settings.value.uiZoom = next;
	settings.update(false);
	return true;
}

function parseKeyString(keyString) {
	if (!keyString) return [];
	return String(keyString)
		.split("|")
		.map((combo) => combo.trim())
		.filter(Boolean);
}

function hasOwnBindingOverride(name) {
	return Object.prototype.hasOwnProperty.call(resolvedKeyBindings ?? {}, name);
}

function resolveBindingInfo(name) {
	const baseBinding = keyBindings[name] ?? null;
	if (!hasOwnBindingOverride(name)) return baseBinding;

	const override = resolvedKeyBindings?.[name];
	if (override === null) {
		return baseBinding ? { ...baseBinding, key: null } : { key: null };
	}

	if (!override || typeof override !== "object") {
		return baseBinding;
	}

	return baseBinding ? { ...baseBinding, ...override } : override;
}

function buildResolvedKeyBindingsSnapshot() {
	const bindingNames = new Set([
		...Object.keys(keyBindings),
		...Object.keys(resolvedKeyBindings ?? {}),
	]);

	return Object.fromEntries(
		Array.from(bindingNames, (name) => [name, resolveBindingInfo(name)]).filter(
			([, binding]) => binding,
		),
	);
}

function rebuildKeymap() {
	cachedResolvedKeyBindings = buildResolvedKeyBindingsSnapshot();
	const candidates = [];
	let order = 0;
	commandMap.forEach((command, name) => {
		const bindingInfo = resolveBindingInfo(name);
		command.description =
			bindingInfo?.description || command.defaultDescription;
		const keySource =
			bindingInfo && Object.prototype.hasOwnProperty.call(bindingInfo, "key")
				? bindingInfo.key
				: (command.defaultKey ?? null);
		command.key = keySource;
		const combos = parseKeyString(keySource);
		combos.forEach((combo) => {
			const cmKey = toCodeMirrorKey(combo);
			if (!cmKey) return;
			candidates.push({
				name,
				key: cmKey,
				rawKey: combo,
				order: order++,
				priority: getBindingPriority(name),
			});
		});
	});

	candidates.sort(
		(left, right) => right.priority - left.priority || left.order - right.order,
	);

	const bindings = [];
	const claimedKeys = new Map();
	const effectiveKeys = new Map();
	const conflicts = [];
	for (const candidate of candidates) {
		const canonicalKey = canonicalizeKeyBinding(candidate.key);
		const claimed = Array.from(claimedKeys.entries()).find(([key]) =>
			keyBindingsConflict(key, canonicalKey),
		);
		if (claimed) {
			const [claimedKey, owner] = claimed;
			const appCommandShadowsCodeMirrorDefault =
				APP_KEY_BINDING_NAMES.has(owner) &&
				CODEMIRROR_COMMAND_NAMES.has(candidate.name) &&
				candidate.priority === 10;
			const repeatedKeyForSameCommand =
				owner === candidate.name && claimedKey === canonicalKey;
			if (!repeatedKeyForSameCommand && !appCommandShadowsCodeMirrorDefault) {
				conflicts.push({
					key: candidate.key,
					command: candidate.name,
					shadowedBy: owner,
				});
			}
			continue;
		}

		claimedKeys.set(canonicalKey, candidate.name);
		if (!effectiveKeys.has(candidate.name)) {
			effectiveKeys.set(candidate.name, []);
		}
		effectiveKeys.get(candidate.name).push(candidate.rawKey);
		bindings.push({
			key: candidate.key,
			run: (view) => executeCommand(candidate.name, view),
			preventDefault: true,
		});
	}

	cachedEffectiveKeyBindings = Object.fromEntries(
		Object.entries(cachedResolvedKeyBindings).map(([name, binding]) => [
			name,
			{
				...binding,
				key: effectiveKeys.get(name)?.join("|") || null,
			},
		]),
	);
	cachedKeyBindingConflicts = conflicts;
	cachedKeymap = bindings;
	resolvedKeyBindingsVersion += 1;
	return bindings;
}

function getBindingPriority(name) {
	if (APP_KEY_BINDING_NAMES.has(name)) return 40;
	if (!Object.prototype.hasOwnProperty.call(keyBindings, name)) return 30;

	const override = resolvedKeyBindings?.[name];
	if (
		override &&
		typeof override === "object" &&
		Object.prototype.hasOwnProperty.call(override, "key") &&
		override.key !== keyBindings[name]?.key
	) {
		return 20;
	}

	return 10;
}

function resolveCommand(name) {
	return commandMap.get(name) || null;
}

function commandRunsInReadOnly(command, view) {
	if (!view) return command.readOnly;
	return view.state?.readOnly ? !!command.readOnly : true;
}

export function executeCommand(name, view, args) {
	const command = resolveCommand(name);
	if (!command) return false;
	const targetView = command.requiresView
		? resolveView(view)
		: resolveView(view) || null;
	if (command.requiresView && !targetView) return false;
	if (!commandRunsInReadOnly(command, targetView)) return false;
	try {
		const result = command.run(targetView, args);
		return result !== false;
	} catch (error) {
		console.error(`Failed to execute command ${name}`, error);
		return false;
	}
}

export function getRegisteredCommands() {
	return Array.from(commandMap.values()).map((command) => ({
		name: command.name,
		description: command.description || command.defaultDescription,
		key: command.key || null,
	}));
}

export function getResolvedKeyBindings() {
	return cachedResolvedKeyBindings;
}

export function getEffectiveKeyBindings() {
	return cachedEffectiveKeyBindings;
}

export function getKeyBindingConflicts() {
	return cachedKeyBindingConflicts.map((conflict) => ({ ...conflict }));
}

export function getResolvedKeyBindingsVersion() {
	return resolvedKeyBindingsVersion;
}

export function getCommandKeymapExtension() {
	return commandKeymapCompartment.of(keymap.of(cachedKeymap));
}

export async function setKeyBindings(view) {
	await loadCustomKeyBindings();
	const bindings = rebuildKeymap();
	const resolvedView = resolveView(view);
	if (resolvedView) commandViews.add(resolvedView);
	for (const knownView of commandViews) {
		if (!knownView.dom?.isConnected) {
			commandViews.delete(knownView);
			continue;
		}
		applyCommandKeymap(knownView, bindings);
	}
	return getKeyBindingConflicts();
}

async function loadCustomKeyBindings() {
	try {
		const bindingsFile = fsOperation(KEYBINDING_FILE);
		if (await bindingsFile.exists()) {
			const bindings = await bindingsFile.readFile("json");
			if (
				!bindings ||
				typeof bindings !== "object" ||
				Array.isArray(bindings)
			) {
				throw new TypeError("Key bindings must be a JSON object");
			}

			let updated = false;
			Object.keys(keyBindings).forEach((key) => {
				const stored = bindings[key];
				if (!(key in bindings)) {
					bindings[key] = keyBindings[key];
					updated = true;
				} else if (
					stored &&
					typeof stored === "object" &&
					stored.key == null &&
					keyBindings[key]?.key != null
				) {
					// A default shortcut shipped for an entry the user never
					// re-bound (stored key is still the original null) —
					// adopt it. Deliberately cleared bindings are rare and
					// can simply be cleared again in settings.
					bindings[key] = keyBindings[key];
					updated = true;
				}
			});
			resolvedKeyBindings = bindings;
			if (updated) {
				bindingsFile
					.writeFile(JSON.stringify(bindings, undefined, 2))
					.catch((error) => {
						window.log?.("error", "Failed to back-fill new key bindings!");
						window.log?.("error", error);
					});
			}
		} else {
			throw new Error("Key binding file not found");
		}
	} catch (error) {
		await resetKeyBindings();
		resolvedKeyBindings = keyBindings;
	}
}

export async function resetKeyBindings() {
	try {
		const fs = fsOperation(KEYBINDING_FILE);
		const fileName = Url.basename(KEYBINDING_FILE);
		const content = JSON.stringify(keyBindings, undefined, 2);
		if (!(await fs.exists())) {
			await fsOperation(DATA_STORAGE).createFile(fileName, content);
			return;
		}
		await fs.writeFile(content);
	} catch (error) {
		window.log?.("error", "Reset Keybinding failed!");
		window.log?.("error", error);
	}
}

/**
 * Persists one or more key-binding overrides («<name>: <key|null>») to
 * the keybindings file and re-resolves the active keymap.
 * @param {Record<string, string|null>} changes command name → new key
 * (null/"" unbinds)
 * @returns {Promise<{key:string, command:string, shadowedBy:string}[]>}
 * the conflicts of the rebuilt keymap (empty when none)
 */
export async function saveKeyBindings(changes) {
	await loadCustomKeyBindings();
	const bindings = resolvedKeyBindings || keyBindings;
	for (const [name, key] of Object.entries(changes ?? {})) {
		const base = bindings[name] ?? keyBindings[name] ?? { name };
		bindings[name] = {
			...base,
			key: key == null || key === "" ? null : String(key),
		};
	}
	try {
		const fs = fsOperation(KEYBINDING_FILE);
		const fileName = Url.basename(KEYBINDING_FILE);
		const content = JSON.stringify(bindings, undefined, 2);
		if (!(await fs.exists())) {
			await fsOperation(DATA_STORAGE).createFile(fileName, content);
		} else {
			await fs.writeFile(content);
		}
	} catch (error) {
		window.log?.("error", "Save key binding failed!");
		window.log?.("error", error);
	}
	return setKeyBindings();
}

export { commandKeymapCompartment };

export function registerExternalCommand(descriptor = {}) {
	const normalized = normalizeExternalCommand(descriptor);
	if (!normalized) return null;

	const { name } = normalized;
	if (commandMap.has(name)) {
		commandMap.delete(name);
	}

	addCommand(normalized);
	const stored = commandMap.get(name);
	if (stored) {
		stored.key = normalized.key ?? stored.key;
	}

	rebuildKeymap();
	return stored;
}

export function removeExternalCommand(name) {
	if (!name) return false;
	const exists = commandMap.has(name);
	if (!exists) return false;
	commandMap.delete(name);
	rebuildKeymap();
	return true;
}

export function refreshCommandKeymap(view) {
	const resolvedView = resolveView(view);
	applyCommandKeymap(resolvedView);
}

function normalizeExternalCommand(descriptor) {
	const name =
		typeof descriptor?.name === "string" ? descriptor.name.trim() : "";
	if (!name) {
		console.warn("Command registration skipped: missing name", descriptor);
		return null;
	}
	const exec = typeof descriptor?.exec === "function" ? descriptor.exec : null;
	if (!exec) {
		console.warn(
			`Command registration skipped for "${name}": exec must be a function.`,
		);
		return null;
	}

	const requiresView = descriptor?.requiresView ?? true;
	const key = normalizeExternalKey(descriptor?.bindKey);

	return {
		name,
		description: descriptor?.description || humanizeCommandName(name),
		readOnly: descriptor?.readOnly ?? true,
		requiresView,
		key,
		run(view, args) {
			try {
				const resolvedView = resolveView(view);
				if (requiresView && !resolvedView) return false;
				const result = exec(resolvedView || null, args);
				return result !== false;
			} catch (error) {
				console.error(`Command \"${name}\" failed`, error);
				return false;
			}
		},
	};
}

function normalizeExternalKey(bindKey) {
	if (!bindKey) return null;
	if (typeof bindKey === "string") return bindKey;
	const combos = [];
	if (typeof bindKey === "object") {
		const pushCombo = (combo) => {
			if (typeof combo === "string" && combo.trim()) combos.push(combo.trim());
		};
		pushCombo(bindKey.win);
		pushCombo(bindKey.linux);
		pushCombo(bindKey.mac);
	}
	return combos.length ? combos.join("|") : null;
}

function applyCommandKeymap(view, bindings = cachedKeymap) {
	if (!view) return;
	commandViews.add(view);
	view.dispatch({
		effects: commandKeymapCompartment.reconfigure(
			keymap.of(bindings ?? cachedKeymap),
		),
	});
}
