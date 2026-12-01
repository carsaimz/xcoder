/**
 * GitHub Gists — list, view, create from the current file, save files into
 * the project, edit and delete. Built on ghApiGet/ghApiSend (same native
 * transport as the rest of the GitHub integration) and wired into the Git
 * sidebar app's «⋯» menu.
 *
 * API surface: https://docs.github.com/rest/gists/gists
 */

import fsOperation from "fileSystem";
import toast from "components/toast";
import alert from "dialogs/alert";
import confirm from "dialogs/confirm";
import loader from "dialogs/loader";
import prompt from "dialogs/prompt";
import select from "dialogs/select";
import { defaultDownloadDir } from "lib/downloadManager";
import { ghApiGet, ghApiSend, ghToken } from "lib/ghRepos";
import openFile from "lib/openFile";
import settings from "lib/settings";
import Url from "utils/Url";

const t = (key, fallback) => strings[key] || fallback;

const GISTS_URL = "https://api.github.com/gists?per_page=100";
const gistUrl = (id) => `https://api.github.com/gists/${id}`;

/**
 * Lists the signed-in user's gists (newest first).
 * @returns {Promise<Array<object>>}
 */
export async function listGhGists() {
	const token = ghToken();
	if (!token) {
		throw new Error(
			t("github token needed", "Sign in or set a token to use gists"),
		);
	}
	const gists = await ghApiGet(GISTS_URL, token);
	return Array.isArray(gists) ? gists : [];
}

/**
 * Fetches one gist (metadata + files with contents).
 * @param {string} id gist id
 * @returns {Promise<object>}
 */
export function getGhGist(id) {
	return ghApiGet(gistUrl(id), ghToken());
}

/**
 * Creates a gist.
 * @param {{filename: string, content: string, description?: string, isPublic?: boolean}} gist
 * @returns {Promise<object>} created gist (has html_url)
 */
export async function createGhGist({
	filename,
	content,
	description,
	isPublic,
}) {
	const token = ghToken();
	if (!token) throw new Error(t("github token needed", "Sign in first"));
	if (!filename)
		throw new Error(t("gists filename needed", "Filename required"));
	return ghApiSend(
		"POST",
		"https://api.github.com/gists",
		{
			description: description || "",
			files: { [filename]: { content: content ?? "" } },
			public: Boolean(isPublic),
		},
		token,
	);
}

/**
 * Edits a gist (description and/or file contents/additions).
 * @param {string} id gist id
 * @param {{description?: string, files?: object}} patch
 * @returns {Promise<object>}
 */
export function updateGhGist(id, patch) {
	return ghApiSend("PATCH", gistUrl(id), patch || {}, ghToken());
}

/**
 * Deletes a gist permanently.
 * @param {string} id gist id
 * @returns {Promise<null>}
 */
export async function deleteGhGist(id) {
	await ghApiSend("DELETE", gistUrl(id), {}, ghToken());
	return null;
}

/**
 * First file name of a gist (used for default titles).
 * @param {object} gist
 * @returns {string}
 */
function firstFilename(gist) {
	return Object.keys(gist?.files || {})[0] || "";
}

/**
 * Short label for a gist row: description or first file name.
 * @param {object} gist
 * @returns {string}
 */
function gistTitle(gist) {
	return gist.description || firstFilename(gist) || gist.id || "?";
}

/**
 * Updates the description of a gist via prompt.
 * @param {object} gist
 * @returns {Promise<boolean>} whether the description changed
 */
export async function renameGist(gist) {
	const value = await prompt(
		t("gists edit description", "New description"),
		gist.description || "",
		"text",
	);
	if (value === null) return false;
	const hide = await loader.show();
	try {
		await updateGhGist(gist.id, { description: value.trim() });
		return true;
	} catch (error) {
		alert(t("gists", "Gists"), String(error.message || error));
		return false;
	} finally {
		hide();
	}
}

/**
 * Asks for a destination inside the current project (or Download) and
 * saves a gist file there, then opens it in the editor.
 * @param {string} filename default file name
 * @param {string} content file content
 * @returns {Promise<boolean>} saved
 */
export async function saveGistFileToProject(filename, content) {
	let dir = "";
	const activeUri = window.editorManager?.activeFile?.uri || "";
	if (activeUri) {
		dir = Url.dirname(activeUri);
	} else {
		// no project open — land in the app Downloads folder the viewer page
		// can reach (same fallback the Downloads viewer uses)
		dir = defaultDownloadDir();
	}
	if (!dir) {
		alert(
			t("gists", "Gists"),
			t("gists no project", "Open a folder first to save gist files"),
		);
		return false;
	}
	const name = await prompt(
		t("gists save as", "Save gist file as"),
		filename || "gist.txt",
		"text",
	);
	if (!name) return false;
	const cleanName = String(name).trim();
	if (!cleanName) return false;
	const fileUrl = Url.join(dir, cleanName);
	const fs = fsOperation(fileUrl);
	if (await fs.exists()) {
		const overwrite = await confirm(
			t("gists save as", "Save gist file as"),
			`${cleanName}: ${t("gists overwrite", "File exists — overwrite?")}`,
		);
		if (!overwrite) return false;
		await fs.writeFile(content);
	} else {
		await fsOperation(dir).createFile(cleanName, content);
	}
	await openFile(fileUrl, { render: true });
	return true;
}

/**
 * Actions available on one gist (view/save/copy/edit/delete).
 * @param {object} gist gist object from the API
 * @returns {Promise<void>}
 */
export async function gistActionsFlow(gist) {
	const filenames = Object.keys(gist?.files || {});
	const options = [
		{
			value: "save",
			text: t("gists save to project", "Save file in project…"),
			icon: "save",
		},
		{ value: "copy", text: t("gists copy url", "Copy gist URL"), icon: "copy" },
		{
			value: "rename",
			text: t("gists edit description", "Edit description…"),
			icon: "edit",
		},
		{
			value: "open",
			text: t("gists open in browser", "Open in browser"),
			icon: "public",
		},
		{ value: "delete", text: t("gists delete", "Delete gist"), icon: "delete" },
	];
	const choice = await select(
		`${gistTitle(gist)}${gist.public === false ? " • " + t("gists secret", "secret") : ""}`,
		options,
	);
	if (!choice) return;

	try {
		switch (choice) {
			case "save": {
				let filename = firstFilename(gist);
				let content = "";
				if (filenames.length > 1) {
					const picked = await select(
						t("gists pick file", "Choose a file"),
						filenames.map((name) => [name, name, "svg:file-code"]),
					);
					if (!picked) return;
					filename = picked;
				}
				const hide = await loader.show();
				try {
					const fresh = await getGhGist(gist.id);
					const file = fresh?.files?.[filename];
					content = file?.content ?? "";
				} finally {
					hide();
				}
				await saveGistFileToProject(filename, content);
				break;
			}
			case "copy": {
				const { copyText } = await import("utils/clipboard");
				await copyText(gist.html_url || gist.id);
				toast(t("copied", "Copied"), 1500);
				break;
			}
			case "rename": {
				await renameGist(gist);
				break;
			}
			case "open": {
				system.openInBrowser(gist.html_url);
				break;
			}
			case "delete": {
				const ok = await confirm(
					t("gists delete", "Delete gist"),
					`${t("gists delete confirm", "Delete this gist permanently?")}\n${gistTitle(gist)}`,
				);
				if (!ok) return;
				const hide = await loader.show();
				try {
					await deleteGhGist(gist.id);
					toast(t("gists deleted", "Gist deleted"), 2000);
				} finally {
					hide();
				}
				break;
			}
			default:
				break;
		}
	} catch (error) {
		alert(t("gists", "Gists"), String(error.message || error));
	}
}

/**
 * The «Gists…» entry point: pick an existing gist, or create one from the
 * active editor file. Requires a GitHub session (token).
 * @returns {Promise<void>}
 */
export async function gistsFlow() {
	if (!ghToken()) {
		toast(t("github token needed", "Sign in to GitHub to use gists"), 3000);
		return;
	}

	const options = [
		{
			value: "list",
			text: t("gists list", "My gists…"),
			icon: "cod:list-tree",
		},
		{
			value: "create",
			text: t("gists create from file", "New gist from current file"),
			icon: "add",
		},
	];
	const choice = await select(t("gists", "Gists"), options);
	if (!choice) return;

	if (choice === "create") {
		await createGistFromActiveFile();
		return;
	}

	const hide = await loader.show();
	let gists = [];
	try {
		gists = await listGhGists();
	} catch (error) {
		hide();
		alert(t("gists", "Gists"), String(error.message || error));
		return;
	}
	hide();

	if (!gists.length) {
		toast(t("gists empty", "No gists found"), 3000);
		return;
	}

	const optionsList = gists.slice(0, 50).map((gist) => {
		const count = Object.keys(gist.files || {}).length;
		const badge =
			gist.public === false ? ` • ${t("gists secret", "secret")}` : "";
		return [gist.id, `${gistTitle(gist)} (${count}${badge})`, "cod:gist"];
	});
	const pickedId = await select(t("gists list", "My gists"), optionsList);
	if (!pickedId) return;

	const gist = gists.find((item) => item.id === pickedId);
	if (gist) await gistActionsFlow(gist);
}

/**
 * Creates a public/secret gist from the content of the active editor file.
 * @returns {Promise<void>}
 */
export async function createGistFromActiveFile() {
	const activeFile = window.editorManager?.activeFile;
	if (!activeFile) {
		alert(t("gists", "Gists"), t("gists no file", "Open a file first"));
		return;
	}
	const filename = activeFile.filename || "untitled.txt";
	let content = activeFile.session?.doc
		? String(activeFile.session.doc.getText?.() ?? "")
		: "";
	if (!activeFile.session?.doc?.getText) {
		// fallback: read from disk
		try {
			content = await fsOperation(activeFile.uri).readFile(
				settings.value.defaultFileEncoding,
			);
		} catch {
			/* keep empty content */
		}
	}

	const description = await prompt(
		t("gists description", "Gist description"),
		filename,
		"text",
	);
	if (description === null) return;
	const isPublic = await select(t("gists visibility", "Visibility"), [
		["secret", t("gists secret", "Secret (URL only)"), "visibility_off"],
		["public", t("gists public", "Public"), "public"],
	]);
	if (!isPublic) return;

	const hide = await loader.show();
	try {
		const gist = await createGhGist({
			filename,
			content: String(content ?? ""),
			description: String(description || filename),
			isPublic: isPublic === "public",
		});
		const { copyText } = await import("utils/clipboard");
		await copyText(gist?.html_url || gist?.id || "");
		toast(
			`${t("gists created", "Gist created")}: ${gist?.html_url || gist?.id}`,
			4000,
		);
	} catch (error) {
		alert(t("gists", "Gists"), String(error.message || error));
	} finally {
		hide();
	}
}
