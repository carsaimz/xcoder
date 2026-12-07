import fsOperation from "fileSystem";
import toast from "components/toast";
import confirm from "dialogs/confirm";
import select from "dialogs/select";
import { defaultDownloadDir } from "lib/downloadManager";
import { openToolPage } from "pages/tools/toolPage";
import { copyText } from "utils/clipboard";
import helpers from "utils/helpers";
import Url from "utils/Url";
import "./downloads.scss";

/**
 * Downloads viewer — «Como tudo vai para pasta Download no data/ (que nem
 * todos conseguem localizar diretório), que tal adicionar algo como página,
 * no app, que exibe tudo o que tem guardado lá?» (v1.8.51).
 *
 * Where files land:
 *   Android — the app-private folder DATA_STORAGE/Download (fetch/http
 *   transports). Native system downloads (APK updates via DownloadManager)
 *   go to the PUBLIC device Download folder — reachable through the
 *   device-folder toolbar button.
 *   Desktop — the OS Downloads folder (v1.8.53), the same one the browser
 *   uses; in-app downloads land there too.
 *
 * This page surfaces all of it inside the app: folder navigation,
 * size/date, open-in-editor and delete.
 */

const t = (key, fallback) => strings[key] || fallback;

/**
 * Public device Download folder — the Android system DownloadManager writes
 * here (APK updates etc.), while fetch-based downloads land in the app
 * private DATA_STORAGE/Download. Empty string when unavailable (desktop).
 * @returns {string}
 */
function deviceDownloadDir() {
	if (window.xcoderDesktop) return "";
	const root = window.cordova?.file?.externalRootDirectory;
	return root ? Url.join(root, "Download") : "";
}

/** @type {HTMLElement|null} cached tool page container */
let container = null;
/** @type {string|null} last folder the user was browsing (session memory) */
let lastDir = null;

/**
 * @param {number} bytes
 * @returns {string} short human size (B/KB/MB/GB)
 */
function fmtSize(bytes) {
	const n = Number(bytes || 0);
	if (n < 1024) return `${n} B`;
	if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
	if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
	return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * @param {string} url folder url
 * @returns {Promise<{name: string, url: string, isDir: boolean, size: number}[]>}
 */
async function listEntries(url) {
	const children = await fsOperation(url).lsDir();
	return Promise.all(
		children.map(async (child) => {
			const childUrl = child.url || Url.join(url, child.name);
			let size = 0;
			if (!child.isDirectory) {
				try {
					size = Number((await fsOperation(childUrl).stat())?.size || 0);
				} catch {
					/* size is cosmetic */
				}
			}
			return {
				name: String(child.name || Url.basename(childUrl)),
				url: childUrl,
				isDir: Boolean(child.isDirectory),
				size,
			};
		}),
	);
}

/**
 * Opens the full-screen Downloads viewer page (cached tool page shell).
 * @returns {Promise<HTMLElement>}
 */
export function openDownloadsPage() {
	return openToolPage({
		id: "downloads-page",
		titleKey: "downloads folder",
		title: "Downloads",
		className: "dl-app",
		onShow: () => {
			// keep browsing position across opens, but fall back to the root
			// when the remembered folder no longer exists
			const root = defaultDownloadDir();
			lastDir = lastDir && lastDir.startsWith(root) ? lastDir : root;
			render(lastDir).catch((error) => {
				toast(helpers.errorMessage(error), 3000);
			});
		},
		build: buildUi,
	});
}

/**
 * Builds the static shell once per app boot (container is cached).
 * @param {HTMLElement} container
 * @returns {void}
 */
function buildUi(containerEl) {
	container = containerEl;
	containerEl.classList.add("dl-app");
	containerEl.content = (
		<div className="dl-shell">
			<div className="dl-toolbar">
				<span
					className="icon codicon-go-to-file"
					role="button"
					title={t("downloads app folder", "App Download folder")}
					onclick={() => {
						lastDir = defaultDownloadDir();
						render(lastDir).catch(() => {});
					}}
				/>
				<span
					className="icon codicon-device-desktop"
					role="button"
					style={{ display: deviceDownloadDir() ? "" : "none" }}
					title={t("downloads device folder", "Device Download folder")}
					onclick={() => {
						const deviceDir = deviceDownloadDir();
						if (!deviceDir) return;
						lastDir = deviceDir;
						render(deviceDir).catch((error) => {
							toast(helpers.errorMessage(error), 3000);
						});
					}}
				/>
				<span
					className="icon codicon-copy"
					role="button"
					title={t("downloads copy path", "Copy path")}
					onclick={async () => {
						try {
							await copyText(lastDir || defaultDownloadDir());
							toast(t("copied"), 1500);
						} catch {
							/* clipboard denied */
						}
					}}
				/>
				<span
					className="icon codicon-refresh"
					role="button"
					title={strings.refresh || "Refresh"}
					onclick={() =>
						render(lastDir || defaultDownloadDir()).catch(() => {})
					}
				/>
			</div>
			<div className="dl-info" />
			<div className="dl-list" />
		</div>
	);
}

/**
 * Renders the listing of one folder.
 * @param {string} dir
 */
async function render(dir) {
	const $list = container?.querySelector(".dl-list");
	const $info = container?.querySelector(".dl-info");
	if (!$list || !$info) return;

	$info.textContent = dir;
	$list.content = (
		<span className="dl-empty">{strings["loading..."] || "Loading..."}</span>
	);

	let entries;
	try {
		entries = await listEntries(dir);
	} catch (error) {
		$list.content = (
			<span className="dl-empty">{helpers.errorMessage(error)}</span>
		);
		return;
	}

	// folders first, then files, both alphabetically
	entries.sort((a, b) =>
		a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name),
	);

	const total = entries.reduce((sum, item) => sum + item.size, 0);
	$info.textContent = `${dir}  •  ${t("downloads items", "{n} items • {size}")
		.replace("{n}", String(entries.length))
		.replace("{size}", fmtSize(total))}`;

	if (!entries.length) {
		$list.content = (
			<span className="dl-empty">
				<span className="icon codicon-folder-opened dl-empty-icon" />
				{t(
					"downloads empty",
					"Nothing here yet — files saved by Sketch2Code, Icon Studio, Scraper and downloads land in this folder.",
				)}
			</span>
		);
		return;
	}

	$list.content = entries.map((entry) => {
		const $row = (
			<div
				className="dl-row"
				data-url={entry.url}
				data-dir={entry.isDir ? "1" : ""}
			>
				<span
					className={`icon ${entry.isDir ? "codicon-folder" : "codicon-file"}`}
				/>
				<span className="dl-name">{entry.name}</span>
				<span className="dl-size">
					{entry.isDir ? "" : fmtSize(entry.size)}
				</span>
			</div>
		);
		$row.onclick = () => {
			if (entry.isDir) {
				lastDir = entry.url;
				render(entry.url).catch(() => {});
				return;
			}
			fileMenu(entry).catch(() => {});
		};
		return $row;
	});
}

/**
 * Actions for one file: open in the editor or delete.
 * @param {{name: string, url: string, size: number}} entry
 */
async function fileMenu(entry) {
	const action = await select(entry.name, [
		["open", t("downloads open", "Open in editor")],
		["copy", t("downloads copy path", "Copy path")],
		["delete", t("delete", "Delete")],
	]);
	if (!action) return;

	if (action === "open") {
		try {
			const { default: EditorFile } = await import("lib/editorFile");
			new EditorFile(entry.url, { render: true });
		} catch (error) {
			toast(helpers.errorMessage(error), 3000);
		}
		return;
	}

	if (action === "copy") {
		try {
			await copyText(entry.url);
			toast(t("copied"), 1500);
		} catch {
			/* clipboard denied */
		}
		return;
	}

	if (action === "delete") {
		const yes = await confirm(
			entry.name,
			t("downloads delete confirm", "Delete this file? This cannot be undone."),
		);
		if (!yes) return;
		try {
			await fsOperation(entry.url).delete();
			toast(t("downloads deleted", "Deleted"), 1500);
			render(lastDir || defaultDownloadDir()).catch(() => {});
		} catch (error) {
			toast(helpers.errorMessage(error), 3000);
		}
	}
}
