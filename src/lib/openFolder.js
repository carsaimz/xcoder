import fsOperation from "fileSystem";
import sidebarApps from "sidebarApps";
import collapsableList from "components/collapsableList";
import FileTree from "components/fileTree";
import Sidebar from "components/sidebar";
import tile from "components/tile";
import toast from "components/toast";
import alert from "dialogs/alert";
import confirm from "dialogs/confirm";
import prompt from "dialogs/prompt";
import select from "dialogs/select";
import escapeStringRegexp from "escape-string-regexp";
import fileIcons from "lib/fileIcons";
import * as fileSelection from "lib/fileSelection";
import { isPluginArchiveFile } from "lib/pluginFiles";
import copyEntry from "utils/copyEntry";
import helpers from "utils/helpers";
import Path from "utils/Path";
import Uri from "utils/Uri";
import Url from "utils/Url";
import config from "./config";
import * as FileList from "./fileList";
import { loadFileBrowser } from "./lazyImports";
import openFile from "./openFile";
import recents from "./recents";
import appSettings from "./settings";

const isTermuxSafUri = (value = "") =>
	value.startsWith("content://com.termux.documents/tree/");
const isXCoderTerminalPublicSafUri = (value = "") =>
	value.startsWith("content://com.carsaimz.xcoder.documents/tree/");
const isTerminalSafUri = (value = "") =>
	isTermuxSafUri(value) || isXCoderTerminalPublicSafUri(value);

const getTerminalPaths = () => {
	const packageName = window.BuildInfo?.packageName || "com.carsaimz.xcoder";
	const dataDir = `/data/user/0/${packageName}`;
	const alpineRoot = `${dataDir}/files/alpine`;
	const publicDir = `${dataDir}/files/public`;
	return { alpineRoot, publicDir, dataDir };
};

const isTerminalAccessiblePath = (url = "") => {
	if (isXCoderTerminalPublicSafUri(url)) return true;
	const { alpineRoot, publicDir } = getTerminalPaths();
	const cleanUrl = url.replace(/^file:\/\//, "");
	if (cleanUrl.startsWith(alpineRoot) || cleanUrl.startsWith(publicDir)) {
		return true;
	}
	return false;
};

const convertToProotPath = (url = "") => {
	const { alpineRoot, publicDir } = getTerminalPaths();
	if (isXCoderTerminalPublicSafUri(url)) {
		try {
			const { docId } = Uri.parse(url);
			const cleanDocId = /::/.test(url)
				? decodeURIComponent(docId || "")
				: docId || "";
			if (!cleanDocId) return "/public";
			if (cleanDocId.startsWith(publicDir)) {
				return cleanDocId.replace(publicDir, "/public") || "/public";
			}
			if (cleanDocId.startsWith("/public")) {
				return cleanDocId;
			}
			if (cleanDocId.startsWith("public:")) {
				const relativePath = cleanDocId.slice("public:".length);
				return relativePath ? Path.join("/public", relativePath) : "/public";
			}
			const relativePath = cleanDocId
				.replace(/^\/+/, "")
				.replace(/^public\//, "");
			return relativePath ? Path.join("/public", relativePath) : "/public";
		} catch (error) {
			console.warn(
				`Failed to parse public SAF URI for terminal conversion: ${url}`,
			);
			return "/public";
		}
	}
	const cleanUrl = url.replace(/^file:\/\//, "");
	if (cleanUrl.startsWith(publicDir)) {
		return cleanUrl.replace(publicDir, "/public");
	}
	if (cleanUrl.startsWith(alpineRoot)) {
		return cleanUrl.replace(alpineRoot, "") || "/";
	}
	console.warn(`Unrecognized path for terminal conversion: ${url}`);
	return cleanUrl;
};

/**
 * @typedef {import('../components/collapsableList').Collapsible} Collapsible
 */

/**
 * @typedef {object} ClipBoard
 * @property {string} url
 * @property {HTMLElement} $el
 * @property {"cut"|"copy"} action
 */

/**
 * @typedef {object} Folder
 * @property {string} id
 * @property {string} url
 * @property {string} title
 * @property {boolean} listFiles Weather to list all files recursively
 * @property {boolean} saveState
 * @property {Collapsible} $node
 * @property {ClipBoard} clipBoard
 * @property {function(): void} remove
 * @property {function(): void} reload
 * @property {Map<string, boolean>} listState
 */

/**@type {Folder[]} */
export const addedFolder = [];
const XCODER_PLUGIN_MANIFEST_FILE = "plugin.json";
/**
 * Open a folder in the sidebar
 * @param {string} _path
 * @param {object} opts
 * @param {string} opts.name
 * @param {string} [opts.id]
 * @param {boolean} [opts.saveState]
 * @param {boolean} [opts.listFiles]
 * @param {Map<string, boolean>} [opts.listState]
 */
function openFolder(_path, opts = {}) {
	// Same project opened twice through different URL shapes (trailing
	// slash, SAF tree vs doc id) used to create duplicate tiles in the
	// Explorer — compare normalized keys instead of raw strings.
	if (addedFolder.find((folder) => areSameOpenFolderUrl(folder.url, _path))) {
		return;
	}

	const saveState = opts.saveState ?? true;
	const listState = opts.listState || {};
	const title = opts.name;
	let listFiles = opts.listFiles;

	if (!title) {
		throw new Error("Folder name is required");
	}

	const $root = collapsableList(title, "folder", {
		allCaps: true,
		ontoggle: () => {
			setFolderLeadIcon($root, title, { isRoot: true });
			expandList($root);
		},
	});
	setFolderLeadIcon($root, title, { isRoot: true });
	const $text = $root.$title.get(":scope>span.text");

	$root.id = "r" + _path.hashCode();
	$text.style.overflow = "hidden";
	$text.style.whiteSpace = "nowrap";
	$text.style.textOverflow = "ellipsis";
	$root.$title.dataset.type = "root";
	$root.$title.dataset.url = _path;
	$root.$title.dataset.name = title;

	$root.$ul.onclick =
		$root.$ul.oncontextmenu =
		$root.$title.onclick =
		$root.$title.oncontextmenu =
			handleItems;

	recents.addFolder(_path, opts);
	sidebarApps.get("files").append($root);

	const event = {
		url: _path,
		name: title,
	};

	const folder = {
		title,
		remove,
		listFiles,
		saveState,
		listState,
		url: _path,
		$node: $root,
		id: opts.id,
		clipBoard: {},
		reload() {
			$root.collapse();
			$root.expand();
		},
	};

	if (typeof listFiles !== "boolean") {
		listFiles = appSettings.value.fileBrowser?.listFiles ?? true;
	}

	folder.listFiles = listFiles;
	addedFolder.push(folder);

	editorManager.emit("update", "add-folder");
	editorManager.onupdate("add-folder", event);
	editorManager.emit("add-folder", event);

	if (listFiles) {
		FileList.addRoot({ url: _path, name: title }).catch((err) => {
			console.error("Failed to add root to FileList:", err);
		});
	}

	if (listState[_path]) {
		$root.expand();
	}

	function remove(e) {
		if (e) {
			e.preventDefault();
			e.stopPropagation();
			e.stopImmediatePropagation();
		}

		if ($root.parentElement) {
			$root.remove();
		}

		FileList.remove(_path);
		const index = addedFolder.findIndex((folder) => folder.url === _path);
		if (index !== -1) addedFolder.splice(index, 1);
		editorManager.emit("update", "remove-folder");
		editorManager.onupdate("remove-folder", event);
		editorManager.emit("remove-folder", event);
	}
}

/**
 * Expand the list
 * @param {Collapsible} $list
 */
async function expandList($list) {
	const { $ul, $title } = $list;
	const { url } = $title.dataset;

	const { saveState, listState, $node } = openFolder.find(url);
	const startLoading = () => $node.$title.classList.add("loading");
	const stopLoading = () => $node.$title.classList.remove("loading");

	if (!$ul) return;

	// Cleanup existing file tree, including one still loading: toggling while
	// it loads would otherwise render both trees into the same list.
	for (const tree of [$ul._fileTree, $ul._pendingFileTree]) tree?.destroy();
	$ul._fileTree = null;
	$ul._pendingFileTree = null;
	$ul.innerHTML = "";

	if (saveState) listState[url] = $list.unclasped;
	if (!$list.unclasped) return;

	let fileTree;
	try {
		startLoading();

		fileTree = new FileTree($ul, {
			getEntries: (dirUrl) => fsOperation(dirUrl).lsDir(),
			expandedState: listState,
			onExpandedChange: (folderUrl, isExpanded) => {
				if (saveState) listState[folderUrl] = isExpanded;
			},
			onFileClick: (fileUrl, fileName, $tile, e) => {
				handleClick("file", fileUrl, fileName, $tile, e);
			},
			onRowSelect: (rowUrl, orderedUrls, mode) => {
				if (mode === "range") {
					fileSelection.selectRange(rowUrl, orderedUrls);
				} else {
					fileSelection.toggle(rowUrl, orderedUrls);
				}
			},
			onContextMenu: (type, itemUrl, name, $target) => {
				handleContextmenu(type, itemUrl, name, $target);
			},
		});

		$ul._pendingFileTree = fileTree;
		await fileTree.load(url);
		// A later toggle replaced this tree while it loaded.
		if ($ul._pendingFileTree !== fileTree) return;
		$ul._pendingFileTree = null;
		$ul._fileTree = fileTree;
	} catch (err) {
		// A newer toggle owns the list now; don't collapse it.
		if ($ul._pendingFileTree !== fileTree) return;
		$ul._pendingFileTree = null;
		$list.collapse();
		if (err?.includes?.("Invalid message length")) {
			console.error(err);
			toast("SFTP connection broken. Restart the app");
			return;
		}
		helpers.error(err);
	} finally {
		// Leave the loading bar to a newer load that is still running.
		if (!$ul._pendingFileTree) stopLoading();
	}
}

/**
 * Handle click event
 * @param {Event} e
 */
function handleItems(e) {
	const mode = e.type;
	const $target = e.target;
	if (!($target instanceof HTMLElement)) return;
	const type = $target.dataset.type;
	if (!type) return;
	const url = $target.dataset.url;
	const name = $target.dataset.name;

	if (mode === "click") {
		handleClick(type, url, name, $target);
	} else if (mode === "contextmenu") {
		handleContextmenu(type, url, name, $target);
	}
}

/**
 * Handle contextmenu
 * @param {"file"|"dir"|"root"} type
 * @param {string} url
 * @param {string} name
 * @param {HTMLElement} $target
 */
async function handleContextmenu(type, url, name, $target) {
	if (appSettings.value.vibrateOnTap) {
		navigator.vibrate(config.VIBRATION_TIME);
	}
	if (fileSelection.isSelectionMode()) {
		return handleSelectionMenu(type, url, name, $target);
	}
	const { clipBoard, $node } = openFolder.find(url);
	const cancel = `${strings.cancel}${clipBoard ? ` (${strings[clipBoard.action]})` : ""}`;
	const COPY = ["copy", strings.copy, "copy"];
	const CUT = ["cut", strings.cut, "cut"];
	const COPY_RELATIVE_PATH = [
		"copy-relative-path",
		strings["copy relative path"],
		"attach_file",
	];
	const REMOVE = ["delete", strings.delete, "delete"];
	const RENAME = ["rename", strings.rename, "edit"];
	const PASTE = ["paste", strings.paste, "paste", !!clipBoard];
	const NEW_FILE = ["new file", strings["new file"], "document-add"];
	const NEW_FOLDER = ["new folder", strings["new folder"], "folder-add"];
	const CANCEL = ["cancel", cancel, "clearclose"];
	const OPEN_FOLDER = ["open-folder", strings["open folder"], "folder"];
	const INSERT_FILE = ["insert-file", strings["insert file"], "file_copy"];
	const CLOSE_FOLDER = ["close", strings["close"], "folder-remove"];
	const INSTALL_PLUGIN = [
		"install-plugin",
		strings["install as plugin"] || "Install as Plugin",
		"extension",
	];
	const OPEN_SSH_TERMINAL = [
		"open-ssh-terminal",
		strings["open ssh terminal"] || "Open SSH Terminal",
		"terminal",
	];

	let options;

	const SELECT = ["select", strings["select items"] || "Select", "checklist"];

	if (helpers.isFile(type)) {
		options = [SELECT, COPY, CUT, COPY_RELATIVE_PATH, RENAME, REMOVE];
		if (isPluginArchiveFile(url)) {
			// .xcoder/.acode packages: the manifest lives inside the archive.
			options.push(INSTALL_PLUGIN);
		} else if (
			url.toLowerCase().endsWith(".zip") &&
			(await fsOperation(
				Url.dirname(url) + XCODER_PLUGIN_MANIFEST_FILE,
			).exists())
		) {
			options.push(INSTALL_PLUGIN);
		}
	} else if (helpers.isDir(type)) {
		options = [SELECT, COPY, CUT, COPY_RELATIVE_PATH, REMOVE, RENAME];

		if (clipBoard.url != null) {
			options.push(PASTE);
		}

		options.push(NEW_FILE, NEW_FOLDER, OPEN_FOLDER, INSERT_FILE);

		if (isTerminalAccessiblePath(url)) {
			const OPEN_IN_TERMINAL = [
				"open-in-terminal",
				strings["open in terminal"] || "Open in Terminal",
				"terminal",
			];
			options.push(OPEN_IN_TERMINAL);
		} else if (/^sftp:/.test(url)) {
			options.push(OPEN_SSH_TERMINAL);
		}
	} else if (type === "root") {
		options = [];

		if (clipBoard.url != null) {
			options.push(PASTE);
		}

		options.push(NEW_FILE, NEW_FOLDER, INSERT_FILE);

		if (isTerminalAccessiblePath(url)) {
			const OPEN_IN_TERMINAL = [
				"open-in-terminal",
				strings["open in terminal"] || "Open in Terminal",
				"terminal",
			];
			options.push(OPEN_IN_TERMINAL);
		} else if (/^sftp:/.test(url)) {
			options.push(OPEN_SSH_TERMINAL);
		}

		options.push(CLOSE_FOLDER);
	}

	if (clipBoard.action) options.push(CANCEL);

	try {
		const option = await select(name, options);
		await execOperation(type, option, url, $target, name);
	} catch (error) {
		console.error(error);
		helpers.error(error);
	} finally {
		$node.$title.classList.remove("loading");
	}
}

/**
 * @param {"dir"|"file"|"root"} type
 * @param {"copy"|"cut"|"delete"|"rename"|"paste"|"new file"|"new folder"|"cancel"|"open-folder"|"install-plugin"|"open-in-terminal"|"open-ssh-terminal"|"copy-relative-path"} action
 * @param {string} url target url
 * @param {HTMLElement} $target target element
 * @param {string} name Name of file or folder
 */
function execOperation(type, action, url, $target, name) {
	const { clipBoard, $node, remove, url: rootUrl } = openFolder.find(url);
	const startLoading = () => $node.$title.classList.add("loading");
	const stopLoading = () => $node.$title.classList.remove("loading");

	switch (action) {
		case "copy":
		case "cut":
			return clipBoardAction();

		case "delete":
			return deleteFile();

		case "rename":
			return renameFile();

		case "paste":
			return paste();

		case "new file":
		case "new folder":
			return createNew();

		case "cancel":
			return cancelAction();

		case "open-folder":
			return open();

		case "insert-file":
			return insertFile();

		case "close":
			return remove();

		case "install-plugin":
			return installPlugin();

		case "open-in-terminal":
			return openInTerminal();

		case "open-ssh-terminal":
			return openSshTerminal();

		case "copy-relative-path":
			return copyRelativePath();

		case "select":
			return startSelection();

		case "selection-copy":
			return selectionClipboard("copy");

		case "selection-cut":
			return selectionClipboard("cut");

		case "selection-delete":
			return selectionDelete();

		case "selection-open":
			return selectionOpen();

		case "selection-all":
			return selectionAll();

		case "selection-exit":
			return fileSelection.exitSelectionMode();
	}

	/** Enters selection mode with the long-pressed row. */
	function startSelection() {
		fileSelection.enterSelectionMode(url);
		toast(
			strings["selection hint"] ||
				"Selection on — tap files, long-press for actions",
			2500,
		);
	}

	/** Copy/cut every selected row into the folder clipboard. */
	async function selectionClipboard(mode) {
		const urls = fileSelection.selectedUrls();
		if (!urls.length) return;
		clipBoard.urls = urls.slice();
		clipBoard.url = urls[0];
		clipBoard.action = mode;
		clipBoard.$el = $target;
		fileSelection.exitSelectionMode();
		toast(`${urls.length} · ${strings[mode]}`, 2000);
	}

	/** Deletes every selected row (one confirmation). */
	async function selectionDelete() {
		const urls = fileSelection.selectedUrls();
		if (!urls.length) return;
		const confirmation = await confirm(
			strings.warning,
			(
				strings["delete items confirm"] || "Delete {count} selected items?"
			).replace("{count}", String(urls.length)),
		);
		if (!confirmation) return;
		fileSelection.exitSelectionMode();
		startLoading();
		try {
			for (const target of urls) {
				await deleteOne(target);
			}
			toast(strings.success);
		} catch (error) {
			helpers.error(error);
		} finally {
			stopLoading();
		}
	}

	/** Opens up to 10 selected files. */
	async function selectionOpen() {
		const urls = fileSelection.selectedUrls();
		const files = [];
		for (const target of urls) {
			try {
				if (await fsOperation(target).exists()) {
					const stat = await fsOperation(target).stat();
					if (!stat.isDirectory) files.push(target);
				}
			} catch {
				/* vanished between selection and open */
			}
		}
		fileSelection.exitSelectionMode();
		for (const file of files.slice(0, 10)) {
			await openFile(file, { render: false });
		}
		if (files.length) {
			Sidebar.hide();
		} else {
			toast(strings["no files selected"] || "No files in selection");
		}
	}

	/** Selects every visible row of the tapped list. */
	async function selectionAll() {
		const tree = getLoadedFileTree($target?.$ul || $target);
		fileSelection.selectAll(tree?.entryUrls?.() || [url]);
	}

	async function installPlugin() {
		try {
			let pluginName = name;
			if (!isPluginArchiveFile(url)) {
				// Generic zip: the manifest sits next to the archive.
				const manifest = JSON.parse(
					await fsOperation(
						Url.dirname(url) + XCODER_PLUGIN_MANIFEST_FILE,
					).readFile("utf8"),
				);
				pluginName = manifest.name || pluginName;
			}
			const { default: installPlugin } = await import("lib/installPlugin");
			await installPlugin(url, pluginName);
			toast(strings["success"], 3000);
		} catch (error) {
			helpers.error(error);
			console.error(error);
		}
	}

	async function copyRelativePath() {
		try {
			// Validate inputs
			if (!url) {
				console.error("File path not available");
				return;
			}

			if (!rootUrl) {
				console.error("Root folder not found");
				return;
			}

			let relativePath;

			// Try using Url.pathname for protocol-based URLs
			const rootPath = Url.pathname(rootUrl);
			const targetPath = Url.pathname(url);

			if (rootPath && targetPath) {
				// Both pathnames extracted successfully
				relativePath = Path.convertToRelative(rootPath, targetPath);
			} else {
				// Fallback: Use simple string comparison for URIs where pathname extraction fails
				const cleanRoot = rootUrl.endsWith("/")
					? rootUrl.slice(0, -1)
					: rootUrl;
				const cleanTarget = url.endsWith("/") ? url.slice(0, -1) : url;

				// Check if target URL starts with root URL
				if (cleanTarget.startsWith(cleanRoot)) {
					relativePath = cleanTarget.slice(cleanRoot.length + 1);
				} else {
					// If not a child path, just use basename
					relativePath = Url.basename(url);
				}
			}

			if (!relativePath) {
				console.error("Unable to calculate relative path");
				return;
			}

			if (cordova.plugins.clipboard) {
				cordova.plugins.clipboard.copy(relativePath);
			} else {
				console.error("Clipboard not available");
				toast("Clipboard not available");
			}
		} catch (error) {
			console.error("Failed to copy relative path:", error);
		}
	}

	async function openInTerminal() {
		try {
			const { TerminalManager } = await import(
				/* webpackChunkName: "terminal" */ "components/terminal"
			);
			const prootPath = convertToProotPath(url);
			const terminal = await TerminalManager.createTerminal({
				name: `Terminal - ${name}`,
				render: true,
			});
			if (terminal?.component) {
				const waitForConnection = (timeoutMs = 5000) =>
					new Promise((resolve, reject) => {
						const startTime = Date.now();
						const check = () => {
							if (terminal.component.isConnected) {
								resolve();
							} else if (Date.now() - startTime > timeoutMs) {
								reject(new Error("Terminal connection timeout"));
							} else {
								setTimeout(check, 50);
							}
						};
						check();
					});
				await waitForConnection();
				terminal.component.write(`cd ${JSON.stringify(prootPath)}\n`);
				Sidebar.hide();
			}
		} catch (error) {
			console.error("Failed to open terminal:", error);
			const errorMsg = error.message || "Unknown error occurred";
			toast(`Failed to open terminal: ${errorMsg}`);
		}
	}

	async function openSshTerminal() {
		try {
			const { TerminalManager } = await import(
				/* webpackChunkName: "terminal" */ "components/terminal"
			);
			await TerminalManager.createRemoteTerminal({ url, name });
			Sidebar.hide();
		} catch (error) {
			console.error("Failed to open SSH terminal:", error);
			toast(`Failed to open SSH terminal: ${error.message || "Unknown error"}`);
		}
	}

	async function deleteFile() {
		const msg = strings["delete entry"].replace("{name}", name);
		const confirmation = await confirm(strings.warning, msg);
		if (!confirmation) return;
		startLoading();
		try {
			if (await fsOperation(url).exists()) {
				await deleteOne(url);
				toast(strings.success);
			}
		} finally {
			stopLoading();
		}
	}

	/**
	 * Deletes any entry (file or folder) and updates every index —
	 * shared by the single-row delete and the batch selection delete.
	 * @param {string} targetUrl
	 */
	async function deleteOne(targetUrl) {
		let isFile = true;
		try {
			const stat = await fsOperation(targetUrl).stat();
			isFile = !stat.isDirectory;
		} catch {
			return;
		}
		recents.removeFile(targetUrl);
		if (isFile) {
			await fsOperation(targetUrl).delete();
			removeEntryFromOpenFolder(targetUrl);
			const file = editorManager.getFile(targetUrl, "uri");
			if (file) file.uri = null;
			editorManager.onupdate("delete-file");
			editorManager.emit("update", "delete-file");
		} else {
			if (isTerminalSafUri(targetUrl)) {
				const fs = fsOperation(targetUrl);
				const entries = await fs.lsDir();
				if (entries.length === 0) {
					await fs.delete();
				} else {
					const deleteRecursively = async (currentUrl) => {
						const currentFs = fsOperation(currentUrl);
						const currentEntries = await currentFs.lsDir();
						for (const entry of currentEntries) {
							if (entry.isDirectory) {
								await deleteRecursively(entry.url);
							} else {
								await fsOperation(entry.url).delete();
							}
						}
						await currentFs.delete();
					};
					await deleteRecursively(targetUrl);
				}
			} else {
				await fsOperation(targetUrl).delete();
			}
			recents.removeFolder(targetUrl);
			helpers.updateUriOfAllActiveFiles(targetUrl, null);
			removeEntryFromOpenFolder(targetUrl);
			editorManager.onupdate("delete-folder");
			editorManager.emit("update", "delete-folder");
		}
		FileList.remove(targetUrl);
	}

	async function renameFile() {
		if (isTermuxSafUri(url) && !helpers.isFile(type)) {
			alert(strings.warning, strings["rename not supported"]);
			return;
		}
		let newName = await prompt(strings.rename, name, "text", {
			match: config.FILE_NAME_REGEX,
			required: true,
		});

		newName = helpers.fixFilename(newName);
		if (!newName || newName === name) return;

		startLoading();
		const fs = fsOperation(url);
		let newUrl;

		if (isTermuxSafUri(url) && helpers.isFile(type)) {
			// Special handling for Termux SAF content files
			const newFilePath = Url.join(Url.dirname(url), newName);
			const content = await fs.readFile();
			await fsOperation(Url.dirname(url)).createFile(newName, content);
			await fs.delete();
			newUrl = newFilePath;
		} else {
			newUrl = await fs.renameTo(newName);
		}

		newName = Url.basename(newUrl);
		if (helpers.isFile(type)) {
			let file = editorManager.getFile(url, "uri");
			if (file) {
				file.uri = newUrl;
				file.filename = newName;
			}
		} else {
			helpers.updateUriOfAllActiveFiles(url, newUrl);
		}
		FileList.rename(url, newUrl);
		await refreshRenamedEntryInOpenFolders(url, newUrl);
		toast(strings.success);
	}

	async function createNew() {
		const msg =
			action === "new file"
				? strings["enter file name"]
				: strings["enter folder name"];

		let newName = await prompt(msg, "", "text", {
			match: config.FILE_NAME_REGEX,
			required: true,
		});

		newName = helpers.fixFilename(newName);
		if (!newName) return;
		startLoading();
		try {
			const isNestedPath = newName.split("/").filter(Boolean).length > 1;
			let newUrl;

			if (action === "new file") {
				newUrl = await helpers.createFileStructure(url, newName);
			} else {
				newUrl = await helpers.createFileStructure(url, newName, false);
			}
			if (!newUrl.created) return;

			if (isNestedPath) {
				await refreshOpenFolder(url);
				FileList.append(newUrl.parentUri, newUrl.uri);
				toast(strings.success);
				return;
			}

			newName = Url.basename(newUrl.uri);
			appendEntryToOpenFolder(url, newUrl.uri, newUrl.type);

			FileList.append(url, newUrl.uri);
			toast(strings.success);
		} catch (error) {
			helpers.error(error);
		} finally {
			stopLoading();
		}
	}

	async function paste() {
		const sources = (
			clipBoard.urls?.length ? clipBoard.urls : [clipBoard.url]
		).filter(Boolean);
		if (!sources.length) {
			alert(strings.warning, "Nothing to paste");
			return;
		}

		startLoading();
		let pasted = 0;
		try {
			for (const source of sources) {
				const ok = await pasteOne(source, url, clipBoard.action, {
					batch: sources.length > 1,
				});
				if (ok) pasted += 1;
			}
			if (pasted) toast(strings.success);
			clearClipboard();
		} catch (error) {
			console.error(error);
			helpers.error(error);
		} finally {
			stopLoading();
		}
	}

	/**
	 * Pastes ONE clipboard entry into destUrl. Returns true on success,
	 * false when the user skipped/conflicted; throws on hard errors.
	 * @param {string} srcUrl
	 * @param {string} destUrl
	 * @param {"copy"|"cut"} clipAction
	 * @param {{batch?: boolean}} [opts]
	 */
	async function pasteOne(srcUrl, destUrl, clipAction, opts = {}) {
		const srcStat = await fsOperation(srcUrl).stat();
		const IS_DIR = Boolean(srcStat.isDirectory);
		const IS_FILE = !IS_DIR;

		// Prevent pasting a folder into itself or its subdirectories
		const sourceUrl = Url.parse(srcUrl).url;
		const targetUrl = Url.parse(destUrl).url;
		if (IS_DIR && sourceUrl === targetUrl) {
			alert(strings.warning, "Cannot paste a folder into itself");
			return false;
		}
		if (
			IS_DIR &&
			(targetUrl.startsWith(sourceUrl + "/") ||
				targetUrl.startsWith(sourceUrl + "\\"))
		) {
			alert(strings.warning, "Cannot paste a folder into its subdirectory");
			return false;
		}

		const fs = fsOperation(srcUrl);
		const itemName = Url.basename(srcUrl);
		const possibleConflictUrl = Url.join(destUrl, itemName);
		const doesExist = await fsOperation(possibleConflictUrl).exists();
		if (doesExist) {
			let confirmation = await confirm(
				strings.warning,
				strings["already exists"]
					? strings["already exists"].replace("{name}", itemName)
					: `"${itemName}" already exists in this location.`,
			);
			if (!confirmation) return false;
		}
		let newUrl;
		if (clipAction === "cut") {
			// Special handling for SAF folders backed by terminal providers —
			// move manually due to SAF limitations
			if (isTerminalSafUri(srcUrl) && IS_DIR) {
				const moveRecursively = async (source, targetParentUrl) => {
					const sourceFs = fsOperation(source);
					const sourceName = Url.basename(source);
					const targetUrl = Url.join(targetParentUrl, sourceName);

					// Create target folder
					await fsOperation(targetParentUrl).createDirectory(sourceName);

					// Get all entries in source folder
					const entries = await sourceFs.lsDir();

					// Move all files and folders recursively
					for (const entry of entries) {
						if (entry.isDirectory) {
							await moveRecursively(entry.url, targetUrl);
						} else {
							const fileContent = await fsOperation(entry.url).readFile();
							const fileName = entry.name || Url.basename(entry.url);
							await fsOperation(targetUrl).createFile(fileName, fileContent);
							await fsOperation(entry.url).delete();
						}
					}

					// Delete the now-empty source folder
					await sourceFs.delete();
					return targetUrl;
				};

				newUrl = await moveRecursively(srcUrl, destUrl);
			} else {
				newUrl = await fs.moveTo(destUrl);
			}
		} else {
			if (appSettings.value.useFileOperationExclusions) {
				const result = await copyEntry(srcUrl, destUrl, {
					excludePatterns: appSettings.value.excludeFolders,
				});
				newUrl = result.url;
				if (!newUrl) {
					toast(strings.skipped);
					return false;
				}
			} else {
				newUrl = await fs.copyTo(destUrl);
			}
		}

		if (clipAction === "cut") {
			if (IS_FILE) {
				const file = editorManager.getFile(srcUrl, "uri");
				if (file) file.uri = newUrl;
			} else if (IS_DIR) {
				helpers.updateUriOfAllActiveFiles(srcUrl, newUrl);
				migrateOpenFolderStateUrls(srcUrl, newUrl);
			}
			removeEntryFromOpenFolder(srcUrl);
			FileList.rename(srcUrl, newUrl);
		} else {
			FileList.append(destUrl, newUrl);
		}

		appendEntryToOpenFolder(destUrl, newUrl, IS_DIR ? "folder" : "file");
		return true;
	}

	async function insertFile() {
		startLoading();
		try {
			const FileBrowser = await loadFileBrowser();
			const file = await FileBrowser("file", strings["insert file"]);
			const sourceFs = fsOperation(file.url);
			const data = await sourceFs.readFile();
			const sourceStats = await sourceFs.stat();
			const insertedFile = await fsOperation(url).createFile(
				sourceStats.name,
				data,
			);
			appendTile($target, createFileTile(sourceStats.name, insertedFile));
			FileList.append(url, insertedFile);
		} catch (error) {
		} finally {
			stopLoading();
		}
	}

	async function clipBoardAction() {
		clipBoard.url = url;
		clipBoard.action = action;
		clipBoard.$el = $target;

		if (action === "cut") $target.classList.add("cut");
		else $target.classList.remove("cut");
	}

	async function open() {
		const FileBrowser = await loadFileBrowser();
		FileBrowser.openFolder({
			url,
			name,
		});
	}

	function cancelAction() {
		clipBoard.$el.classList.remove("cut");
		clearClipboard();
	}

	function clearClipboard() {
		clipBoard.$el = null;
		clipBoard.url = null;
		clipBoard.action = null;
		clipBoard.urls = null;
	}
}

/**
 * Batch actions menu while selection mode is active (long-press on any
 * row or the selection header). Mirrors VS Code's Source Control-style
 * bulk actions.
 * @param {"file"|"dir"|"root"} type
 * @param {string} url
 * @param {string} name
 * @param {HTMLElement} $target
 */
async function handleSelectionMenu(type, url, name, $target) {
	const urls = fileSelection.selectedUrls();
	const count = urls.length || 1;
	const { $node } = openFolder.find(url);

	const DELETE_ALL = [
		"selection-delete",
		(strings.delete || "Delete") + ` (${count})`,
		"delete",
	];
	const COPY_ALL = [
		"selection-copy",
		(strings.copy || "Copy") + ` (${count})`,
		"copy",
	];
	const CUT_ALL = [
		"selection-cut",
		(strings.cut || "Cut") + ` (${count})`,
		"cut",
	];
	const OPEN_ALL = [
		"selection-open",
		strings["open items"] || "Open selected",
		"file_copy",
	];
	const SELECT_ALL = [
		"selection-all",
		strings["select all"] || "Select all",
		"select_all",
	];
	const EXIT = [
		"selection-exit",
		strings["exit selection"] || "Exit selection",
		"clearclose",
	];

	const options = [SELECT_ALL, OPEN_ALL, COPY_ALL, CUT_ALL, DELETE_ALL, EXIT];
	try {
		const option = await select(`(${count}) ${name}`, options);
		if (!option) return;
		await execOperation(type, option, url, $target, name);
	} catch (error) {
		console.error(error);
		helpers.error(error);
	} finally {
		$node.$title.classList.remove("loading");
	}
}

/**
 * Applies/removes the .selected class on explorer tiles whenever the
 * multi-selection changes (VS Code highlight).
 * @param {{urls: string[], active: boolean}} state
 */
function renderSelection(state) {
	const root = sidebarApps.get?.("files") || document;
	root.querySelectorAll?.("[data-url].selected").forEach(($el) => {
		if (!state.urls.includes($el.dataset.url)) {
			$el.classList.remove("selected");
		}
	});
	for (const url of state.urls) {
		const $el = root.querySelector?.(`[data-url="${CSS.escape(url)}"]`);
		if ($el && !$el.classList.contains("selected")) {
			$el.classList.add("selected");
		}
	}
}

fileSelection.onSelectionChange(renderSelection);

/**
 *
 * @param {"file"|"dir"|"root"} type
 * @param {string} url
 * @param {string} [name]
 * @param {HTMLElement} [$target]
 * @param {MouseEvent} [e]
 */
function handleClick(type, uri, name, $target, e) {
	// selection mode (touch) or ctrl/shift modifiers (keyboard):
	// taps select rows instead of opening files — VS Code behaviour
	if (fileSelection.isSelectionMode()) {
		fileSelection.toggle(uri);
		return;
	}
	if (e && (e.ctrlKey || e.metaKey || e.shiftKey)) {
		const tree = getLoadedFileTree($target);
		const ordered = tree?.entryUrls?.() || [];
		if (e.shiftKey) {
			fileSelection.selectRange(uri, ordered);
		} else {
			fileSelection.toggle(uri, ordered);
		}
		return;
	}
	if (!helpers.isFile(type)) return;
	fileSelection.exitSelectionMode();
	openFile(uri, { render: true });
	Sidebar.hide();
}

/**
 * Insert a file into the list
 * @param {HTMLElement} $target
 * @param {HTMLElement} $tile
 */
function appendTile($target, $tile) {
	$target = $target.nextElementSibling;
	const $firstTile = $target.get(":scope>[type=file]");
	if ($firstTile) $target.insertBefore($tile, $firstTile);
	else $target.append($tile);
}

/**
 * Insert folder into the list
 * @param {HTMLElement} $target The target element
 * @param {HTMLElement} $list The tile to be inserted
 */
function appendList($target, $list) {
	$target = $target.nextElementSibling;
	const $firstList = $target.firstElementChild;
	if ($firstList) $target.insertBefore($list, $firstList);
	else $target.append($list);
}

/**
 * Get the active file tree for a folder element, if it has been loaded.
 * @param {HTMLElement} $el
 * @returns {FileTree|null}
 */
function getLoadedFileTree($el) {
	return (
		$el?.$ul?._fileTree || $el?.fileTree || $el?.nextElementSibling?._fileTree
	);
}

function normalizeUrlPathKey(url) {
	if (!url) return url;
	const { url: parsedUrl } = Url.parse(url);

	if (Url.getProtocol(parsedUrl) === "content:") {
		try {
			const { rootUri, docId } = Uri.parse(parsedUrl);
			const normalizedDocId = docId.endsWith("/") ? docId.slice(0, -1) : docId;
			return `${rootUri}::${normalizedDocId}`;
		} catch (error) {
			return parsedUrl;
		}
	}

	if (parsedUrl.endsWith("/") && Url.pathname(parsedUrl) !== "/") {
		return parsedUrl.slice(0, -1);
	}

	return parsedUrl;
}

function areSameOpenFolderUrl(leftUrl, rightUrl) {
	return normalizeUrlPathKey(leftUrl) === normalizeUrlPathKey(rightUrl);
}

function isInsideOpenFolder(url, folderUrl) {
	const urlKey = normalizeUrlPathKey(url);
	const folderKey = normalizeUrlPathKey(folderUrl);
	if (!urlKey || !folderKey) return false;

	return urlKey === folderKey || urlKey.startsWith(`${folderKey}/`);
}

function appendUrlPathSuffix(url, suffix) {
	if (!suffix) return url;
	const { url: parsedUrl, query } = Url.parse(url);
	if (parsedUrl.endsWith("/") && suffix.startsWith("/")) {
		return parsedUrl.slice(0, -1) + suffix + query;
	}
	return parsedUrl + suffix + query;
}

function preserveTrailingSlashShape(url, sourceUrl) {
	const { url: sourcePath } = Url.parse(sourceUrl);
	if (!sourcePath.endsWith("/")) return url;

	const { url: targetPath, query } = Url.parse(url);
	if (targetPath.endsWith("/")) return url;

	return `${targetPath}/${query}`;
}

function getListStateEntries(listState) {
	if (!listState) return [];
	if (listState instanceof Map) return Array.from(listState.entries());
	return Object.entries(listState);
}

function setListStateEntry(listState, key, value) {
	if (listState instanceof Map) {
		listState.set(key, value);
		return;
	}

	listState[key] = value;
}

function deleteListStateEntry(listState, key) {
	if (listState instanceof Map) {
		listState.delete(key);
		return;
	}

	delete listState[key];
}

/**
 * Move saved expanded-state keys after a folder rename.
 * @param {string} oldUrl
 * @param {string} newUrl
 */
function migrateOpenFolderStateUrls(oldUrl, newUrl) {
	if (!oldUrl || !newUrl || areSameOpenFolderUrl(oldUrl, newUrl)) return;

	const oldKey = normalizeUrlPathKey(oldUrl);

	addedFolder.forEach(({ listState }) => {
		const matchingEntries = getListStateEntries(listState).filter(
			([folderUrl]) => {
				return isInsideOpenFolder(folderUrl, oldUrl);
			},
		);

		matchingEntries.forEach(([folderUrl, isExpanded]) => {
			const suffix = normalizeUrlPathKey(folderUrl).slice(oldKey.length);
			const migratedUrl = preserveTrailingSlashShape(
				appendUrlPathSuffix(newUrl, suffix),
				folderUrl,
			);
			deleteListStateEntry(listState, folderUrl);
			setListStateEntry(listState, migratedUrl, isExpanded);
		});
	});
}

function getParentUrl(url) {
	return Url.dirname(url);
}

/**
 * Remove matching rendered entries from expanded folder views.
 * This keeps FileTree's in-memory state aligned with the rendered tree.
 * @param {string} entryUrl
 */
function removeEntryFromOpenFolder(entryUrl) {
	const filesApp = sidebarApps.get("files");
	const $els = Array.from(
		filesApp.getAll(`[data-url="${CSS.escape(entryUrl)}"]`),
	);

	$els.forEach(($el) => {
		const ownerTree =
			$el?.parentElement?._fileTree ||
			$el?.parentElement?.parentElement?._fileTree;

		if (ownerTree) {
			ownerTree.removeEntry(entryUrl);
			return;
		}

		const type = $el.dataset.type;
		if (helpers.isFile(type)) {
			$el.remove();
		} else {
			$el.parentElement?.remove();
		}
	});
}

/**
 * Update matching expanded folder views with a new entry.
 * @param {string} parentUrl
 * @param {string} entryUrl
 * @param {"file"|"folder"} type
 */
function appendEntryToOpenFolder(parentUrl, entryUrl, type) {
	const filesApp = sidebarApps.get("files");
	const $els = filesApp.getAll(`[data-url="${parentUrl}"]`);
	const isDirectory = type === "folder";
	const name = Url.basename(entryUrl);

	Array.from($els).forEach(($el) => {
		if (!(helpers.isDir($el.dataset.type) || $el.dataset.type === "root")) {
			return;
		}

		if (!$el.unclasped) return;

		const fileTree = getLoadedFileTree($el);
		if (fileTree) {
			fileTree.appendEntry(name, entryUrl, isDirectory);
			return;
		}

		if (isDirectory) {
			appendList($el, createFolderTile(name, entryUrl));
		} else {
			appendTile($el, createFileTile(name, entryUrl));
		}
	});
}

/**
 * Refresh matching expanded folder views.
 * @param {string} folderUrl
 */
async function refreshOpenFolder(folderUrl) {
	const folder = openFolder.find(folderUrl);
	if (!folder) return;

	const fileTree = getLoadedFileTree(folder.$node.$title);
	if (!fileTree) return;

	await fileTree.refreshFolder(folderUrl, areSameOpenFolderUrl);
}

/**
 * Refresh affected folder trees after a rename/move.
 * @param {string} oldUrl
 * @param {string} newUrl
 */
async function refreshRenamedEntryInOpenFolders(
	oldUrl,
	newUrl,
	oldParentUrl = getParentUrl(oldUrl),
	newParentUrl = getParentUrl(newUrl),
) {
	if (!oldUrl || !newUrl || areSameOpenFolderUrl(oldUrl, newUrl)) return;

	migrateOpenFolderStateUrls(oldUrl, newUrl);

	const parentUrls = [oldParentUrl, newParentUrl].filter(Boolean);
	const refreshUrls = parentUrls.filter((parentUrl, index) => {
		return !parentUrls.some((otherUrl, otherIndex) => {
			return otherIndex < index && areSameOpenFolderUrl(otherUrl, parentUrl);
		});
	});

	await Promise.all(refreshUrls.map(refreshOpenFolder));
}

/**
 * Move entries into a folder (Explorer drag & drop), skipping those already
 * in the destination and folder-into-itself drops. Returns the moved count.
 * @param {{url: string, type?: string, name?: string, $el?: HTMLElement}[]} items
 * @param {string} targetUrl
 * @returns {Promise<number>}
 */
export async function moveEntries(items, targetUrl) {
	const movable = items.filter(
		({ url }) => !areSameOpenFolderUrl(getParentUrl(url), targetUrl),
	);
	if (!movable.length) return 0;

	const $title = openFolder.find(targetUrl)?.$node.$title;
	$title?.classList.add("loading");
	let moved = 0;
	let lastError;
	try {
		for (const { url } of movable) {
			try {
				if (await moveOneEntry(url, targetUrl)) moved++;
			} catch (error) {
				console.error(error);
				lastError = error;
			}
		}
	} finally {
		$title?.classList.remove("loading");
	}

	if (lastError) helpers.error(lastError);
	else if (moved) toast(strings.success);
	return moved;
}

/**
 * Move one entry into destUrl (cut semantics). Returns true when moved,
 * false when skipped (self-drop, declined overwrite).
 * @param {string} srcUrl
 * @param {string} destUrl
 */
async function moveOneEntry(srcUrl, destUrl) {
	const fs = fsOperation(srcUrl);
	const stat = await fs.stat();
	const IS_DIR = Boolean(stat.isDirectory);

	// A folder can't move into itself or its own subdirectories.
	const sourceUrl = Url.parse(srcUrl).url;
	const targetUrl = Url.parse(destUrl).url;
	if (IS_DIR && areSameOpenFolderUrl(sourceUrl, targetUrl)) return false;
	if (
		IS_DIR &&
		(targetUrl.startsWith(sourceUrl + "/") ||
			targetUrl.startsWith(sourceUrl + "\\"))
	) {
		return false;
	}

	const itemName = Url.basename(srcUrl);
	const conflictUrl = Url.join(destUrl, itemName);
	if (await fsOperation(conflictUrl).exists()) {
		const confirmation = await confirm(
			strings.warning,
			strings["already exists"]
				? strings["already exists"].replace("{name}", itemName)
				: `"${itemName}" already exists in this location.`,
		);
		if (!confirmation) return false;
	}

	let newUrl;
	if (isTerminalSafUri(srcUrl) && IS_DIR) {
		// SAF folders backed by terminal providers can't rename across trees;
		// transfer manually, like the clipboard's cut path does.
		newUrl = await moveSafDirectoryRecursively(srcUrl, destUrl);
	} else {
		try {
			newUrl = await fs.moveTo(destUrl);
		} catch (error) {
			// Cross-provider moves: copy with exclusions, then delete the source.
			const result = await copyEntry(srcUrl, destUrl, {
				excludePatterns: appSettings.value.excludeFolders,
			});
			if (!result?.url) return false;
			await fs.delete();
			newUrl = result.url;
		}
	}

	if (!IS_DIR) {
		const file = editorManager.getFile(srcUrl, "uri");
		if (file) file.uri = newUrl;
	} else {
		helpers.updateUriOfAllActiveFiles(srcUrl, newUrl);
		migrateOpenFolderStateUrls(srcUrl, newUrl);
	}
	removeEntryFromOpenFolder(srcUrl);
	FileList.rename(srcUrl, newUrl);
	appendEntryToOpenFolder(destUrl, newUrl, IS_DIR ? "folder" : "file");
	return true;
}

/**
 * Move a SAF directory through a terminal provider recursively.
 * @param {string} source
 * @param {string} targetParentUrl
 * @returns {Promise<string>} new url
 */
async function moveSafDirectoryRecursively(source, targetParentUrl) {
	const sourceFs = fsOperation(source);
	const sourceName = Url.basename(source);
	const targetUrl = Url.join(targetParentUrl, sourceName);

	await fsOperation(targetParentUrl).createDirectory(sourceName);

	const entries = await sourceFs.lsDir();
	for (const entry of entries) {
		if (entry.isDirectory) {
			await moveSafDirectoryRecursively(entry.url, targetUrl);
		} else {
			const fileContent = await fsOperation(entry.url).readFile();
			const fileName = entry.name || Url.basename(entry.url);
			await fsOperation(targetUrl).createFile(fileName, fileContent);
			await fsOperation(entry.url).delete();
		}
	}

	await sourceFs.delete();
	return targetUrl;
}

/**
 * Create a folder tile
 * @param {string} name
 * @param {string} url
 * @returns {HTMLElement}
 */
function createFolderTile(name, url) {
	const $list = collapsableList(name, "folder", {
		ontoggle: () => {
			setFolderLeadIcon($list, name);
			expandList($list);
		},
	});
	const { $title } = $list;
	$title.dataset.url = url;
	$title.dataset.name = name;
	$title.dataset.type = "dir";
	setFolderLeadIcon($list, name);

	return $list;
}

function setFolderLeadIcon($list, name, options = {}) {
	const $icon = $list.$title?.firstElementChild;
	if (!$icon) return;
	$icon.className = helpers.getIconForFolder(name, {
		expanded: $list.unclasped,
		isRoot: options.isRoot,
	});
}

fileIcons.onChange(() => {
	for (const folder of addedFolder) {
		const $list = folder.$node;
		const name = $list?.$title?.dataset?.name;
		if (!$list || !name) continue;
		setFolderLeadIcon($list, name, { isRoot: true });
	}
});

/**
 * Create a file tile
 * @param {string} name
 * @param {string} url
 * @returns {HTMLElement}
 */
function createFileTile(name, url) {
	const $tile = tile({
		lead: <span className={helpers.getIconForFile(name)}></span>,
		text: name,
	});
	$tile.dataset.url = url;
	$tile.dataset.name = name;
	$tile.dataset.type = "file";

	return $tile;
}

/**
 * Add file or folder to the list if expanded
 * @param {string} url Url of file or folder to add
 * @param {'file'|'folder'} type is file or folder
 */
openFolder.add = async (url, type) => {
	const { url: parent } = await fsOperation(Url.dirname(url)).stat();
	FileList.append(parent, url);
	appendEntryToOpenFolder(parent, url, type);
};

openFolder.renameItem = (oldFile, newFile) => {
	FileList.rename(oldFile, newFile);

	helpers.updateUriOfAllActiveFiles(oldFile, newFile);
	refreshRenamedEntryInOpenFolders(oldFile, newFile).catch(helpers.error);
};

openFolder.removeItem = (url) => {
	FileList.remove(url);
	const folder = addedFolder.find(({ url: fUrl }) => url === fUrl);

	if (folder) {
		folder.remove();
		return;
	}

	removeEntryFromOpenFolder(url);
};

openFolder.removeFolders = (url) => {
	({ url } = Url.parse(url));
	// remove() mutates addedFolder, so iterate over a snapshot to avoid skipping
	// adjacent folders that belong to the same remote storage.
	[...addedFolder].forEach((folder) => {
		if (Url.isSameOrDescendant(folder.url, url)) {
			folder.remove();
		}
	});
};

/**
 * Find the folder that contains the url
 * @param {String} url
 * @returns {Folder}
 */
openFolder.find = (url) => {
	const found = addedFolder.find((folder) =>
		areSameOpenFolderUrl(folder.url, url),
	);
	if (found) return found;
	return addedFolder.find((folder) => isInsideOpenFolder(url, folder.url));
};

export default openFolder;
