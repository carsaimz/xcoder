/**
 * Export project as zip (roadmap Batch X «Export project as zip») — packs
 * the opened project folder into a .zip saved in the app Downloads folder
 * (where the Downloads viewer page can open/share it). jszip is already a
 * dependency (plugin installs and the file browser use it); heavy folders
 * (node_modules/.git) are skipped by default so the archive stays small.
 */

import fsOperation from "fileSystem";
import toast from "components/toast";
import alert from "dialogs/alert";
import loader from "dialogs/loader";
import select from "dialogs/select";
import JSZip from "jszip";
import { defaultDownloadDir } from "lib/downloadManager";
import * as git from "lib/git";
import Url from "utils/Url";

const t = (key, fallback) => strings[key] || fallback;

/** Folders never included (even in the "full" mode — git internals are noise). */
const HARD_SKIP = new Set([".git"]);

/** Folders skipped by the recommended "light" mode. */
const HEAVY_SKIP = new Set(["node_modules"]);

/**
 * Adds one entry to a zip folder, choosing the right encoding flag.
 * @param {object} zipFolder JSZip folder proxy
 * @param {string} name entry name
 * @param {string|ArrayBuffer|Uint8Array} content file content
 */
export function addToZip(zipFolder, name, content) {
	if (typeof content === "string") {
		zipFolder.file(name, content);
		return;
	}
	zipFolder.file(name, content, { binary: true });
}

/**
 * Recursively packs a directory into a JSZip folder.
 * @param {string} dirUrl workspace url of the directory
 * @param {object} zipFolder JSZip folder proxy
 * @param {boolean} [skipHeavy] skip node_modules (recommended)
 * @returns {Promise<object>} the same zipFolder (chainable)
 */
export async function packDirectory(dirUrl, zipFolder, skipHeavy = true) {
	const entries = await fsOperation(dirUrl).lsDir();
	for (const entry of entries) {
		if (entry.isDirectory) {
			if (HARD_SKIP.has(entry.name)) continue;
			if (skipHeavy && HEAVY_SKIP.has(entry.name)) continue;
			await packDirectory(entry.url, zipFolder.folder(entry.name), skipHeavy);
		} else {
			const content = await fsOperation(entry.url).readFile();
			addToZip(zipFolder, entry.name, content);
		}
	}
	return zipFolder;
}

/**
 * Archive file name for a project: `<project>-<YYYYMMDD-HHmm>.zip`.
 * @param {string} projectName
 * @param {Date} [now]
 * @returns {string}
 */
export function zipArchiveName(projectName, now = new Date()) {
	const pad = (value) => String(value).padStart(2, "0");
	const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(
		now.getUTCDate(),
	)}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
	const safeName = String(projectName || "project")
		.replace(/[^\w.-]+/g, "-")
		.replace(/-+$/, "");
	return `${safeName}-${stamp}.zip`;
}

/**
 * The «Export project as zip» flow (Tools hub): asks light/full, packs
 * the opened project and saves the archive in Downloads.
 * @returns {Promise<void>}
 */
export async function exportProjectZipFlow() {
	let root = "";
	try {
		root = await git.gitRoot();
	} catch {
		root = "";
	}
	if (!root) {
		alert(
			t("export zip", "Export project as zip"),
			t("export zip no project", "Open a project first"),
		);
		return;
	}

	const choice = await select(t("export zip", "Export project as zip"), [
		[
			"light",
			t("export zip light", "Skip node_modules and .git (recommended)"),
			"cod:file-zip",
		],
		[
			"full",
			t("export zip full", "Include everything except .git (large)"),
			"folder",
		],
	]);
	if (!choice) return;
	const skipHeavy = choice === "light";

	const projectName = Url.basename(root) || "project";
	const progress = loader.create(
		t("export zip", "Export project as zip"),
		t("export zip building", "Packing project…"),
	);
	try {
		const zip = new JSZip();
		await packDirectory(root, zip, skipHeavy);
		progress.setMessage(t("export zip saving", "Saving archive…"));
		const content = await zip.generateAsync({ type: "arraybuffer" });

		const dir = defaultDownloadDir();
		const name = zipArchiveName(projectName);
		const dest = Url.join(dir, name);
		const fs = fsOperation(dest);
		if (await fs.exists()) {
			await fs.writeFile(content);
		} else {
			await fsOperation(dir).createFile(name, content);
		}
		progress.destroy();
		toast(`${t("export zip done", "Project exported")}: ${dest}`, 3000);
	} catch (error) {
		progress.destroy();
		alert(
			t("export zip", "Export project as zip"),
			String(error.message || error),
		);
	}
}
