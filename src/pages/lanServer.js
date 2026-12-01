import toast from "components/toast";
import confirm from "dialogs/confirm";
import prompt from "dialogs/prompt";
import select from "dialogs/select";
import { defaultDownloadDir } from "lib/downloadManager";
import {
	getLanIps,
	getLanPort,
	getLanRoot,
	isLanServerRunning,
	savedLanPort,
	savedLanRoot,
	startLanServer,
	stopLanServer,
} from "lib/lanServer";
import settings from "lib/settings";
import { copyText } from "utils/clipboard";
import helpers from "utils/helpers";
import "./lanServer.scss";

/**
 * LAN server page (v1.8.52) — «servidor LAN»: serves the workspace (or the
 * app Downloads folder) as a small website on http://<device-ip>:<port>/
 * reachable from other devices of the same Wi-Fi/hotspot. Built on the
 * in-tree NanoHTTPD plugin (lib/lanServer).
 */

const t = (key, fallback) => strings[key] || fallback;

/** @type {HTMLElement|null} cached tool page container */
let container = null;

/**
 * Opens the full-screen LAN server page (cached tool page shell).
 * @returns {Promise<HTMLElement>}
 */
export function openLanServerPage() {
	return import("pages/tools/toolPage").then(({ openToolPage }) =>
		openToolPage({
			id: "lan-server-page",
			titleKey: "lan server",
			title: "LAN server",
			className: "lan-app",
			onShow: render,
			build: buildUi,
		}),
	);
}

/**
 * Builds the static shell once per app boot (container is cached).
 * @param {HTMLElement} containerEl
 */
function buildUi(containerEl) {
	container = containerEl;
	containerEl.content = (
		<div className="lan-shell">
			<div className="lan-status">
				<span className="lan-dot" />
				<span className="lan-status-text">
					{strings["loading..."] || "..."}
				</span>
			</div>

			<div className="lan-row" role="button" onclick={chooseRoot}>
				<span className="icon codicon-folder" />
				<span className="lan-row-main">
					<span className="lan-row-label">
						{t("lan folder", "Folder to share")}
					</span>
					<span className="lan-row-value lan-root">—</span>
				</span>
				<span className="icon chevron" />
			</div>

			<div className="lan-row" role="button" onclick={editPort}>
				<span className="icon codicon-server-process" />
				<span className="lan-row-main">
					<span className="lan-row-label">{t("lan port", "Port")}</span>
					<span className="lan-row-value lan-port">8123</span>
				</span>
				<span className="icon chevron" />
			</div>

			<div className="lan-actions">
				<button className="lan-btn primary lan-start" onclick={onStart}>
					<span className="icon play_arrow" />
					{t("lan start", "Start server")}
				</button>
				<button className="lan-btn danger lan-stop" onclick={onStop}>
					<span className="icon stop" />
					{t("lan stop", "Stop server")}
				</button>
			</div>

			<div className="lan-urls" />

			<div className="lan-hint">
				<span className="icon info" />
				<span>
					{t(
						"lan hint",
						"Other devices on the same Wi-Fi/hotspot open the URL in a browser. Files stream from your device — keep the app open. Anyone on the network can read the shared folder, so stop the server when done.",
					)}
				</span>
			</div>
		</div>
	);
}

/**
 * Chooses the folder to serve: current project, Downloads, or any folder.
 * @returns {Promise<void>}
 */
async function chooseRoot() {
	if (isLanServerRunning()) {
		toast(t("lan stop first", "Stop the server to change the folder"), 2500);
		return;
	}
	const currentProject = await (async () => {
		try {
			const { getRoot } = await import("lib/ai/vshell");
			return await getRoot();
		} catch {
			return "";
		}
	})();

	const options = [];
	if (currentProject) {
		options.push([
			"project",
			t("lan root project", "Current project"),
			"cod:root-folder",
			currentProject,
		]);
	}
	options.push([
		"downloads",
		t("lan root downloads", "Downloads folder"),
		"cod:folder",
		defaultDownloadDir(),
	]);
	options.push([
		"pick",
		t("lan root pick", "Choose another folder…"),
		"cod:folder-opened",
		"",
	]);

	const choice = await select(t("lan folder", "Folder to share"), options);
	if (!choice) return;
	const picked = options.find(([value]) => value === choice);
	const url = picked?.[3];
	if (!url) {
		// "Choose another folder…" — system file browser
		try {
			const FileBrowser = (await import("pages/fileBrowser")).default;
			const res = await FileBrowser(
				"folder",
				t("lan folder", "Folder to share"),
				false,
			);
			if (res?.url) {
				settings.value.lanServerRoot = res.url;
				await settings.update();
			}
		} catch (error) {
			toast(helpers.errorMessage(error), 3000);
		}
		render();
		return;
	}
	settings.value.lanServerRoot = url;
	await settings.update();
	render();
}

/** Edits the LAN port (1024-65535). */
async function editPort() {
	if (isLanServerRunning()) {
		toast(t("lan stop first", "Stop the server to change the port"), 2500);
		return;
	}
	const value = await prompt(
		t("lan port", "Port"),
		String(savedLanPort()),
		"number",
	);
	if (!value) return;
	const port = Number(value);
	if (!Number.isFinite(port) || port < 1024 || port > 65535) {
		toast(t("lan port invalid", "Port must be between 1024 and 65535"), 3000);
		return;
	}
	settings.value.lanServerPort = port;
	await settings.update();
	render();
}

/** Starts the server with the saved root (asks for a folder when none). */
async function onStart() {
	let root = savedLanRoot();
	if (!root) {
		await chooseRoot();
		root = savedLanRoot();
		if (!root) return;
	}
	try {
		const started = await startLanServer(root, savedLanPort());
		settings.value.lanServerRoot = started.root;
		await settings.update();
		toast(`${t("lan started", "LAN server started")}: ${started.port}`, 2000);
	} catch (error) {
		toast(helpers.errorMessage(error), 4000);
	}
	render();
}

/** Stops the server. */
async function onStop() {
	const running = isLanServerRunning();
	if (!running) return;
	const ok = await confirm(
		t("lan stop", "Stop server"),
		t("lan stop confirm", "Stop sharing the folder?"),
	);
	if (!ok) return;
	await stopLanServer();
	render();
}

/**
 * Renders live state: status, folder, port, reachable URLs.
 */
async function render() {
	if (!container?.isConnected) return;
	const running = isLanServerRunning();
	const root = running ? getLanRoot() || "" : savedLanRoot();
	const port = running ? getLanPort() : savedLanPort();

	const $status = container.querySelector(".lan-status");
	const $dot = $status?.querySelector(".lan-dot");
	const $text = $status?.querySelector(".lan-status-text");
	const $root = container.querySelector(".lan-root");
	const $port = container.querySelector(".lan-port");
	const $start = container.querySelector(".lan-start");
	const $stop = container.querySelector(".lan-stop");
	const $urls = container.querySelector(".lan-urls");

	if ($status) $status.classList.toggle("running", running);
	if ($text) {
		$text.textContent = running
			? `${t("lan running", "Sharing")} :${port}`
			: t("lan stopped", "Server stopped");
	}
	if ($root)
		$root.textContent = running ? root : root || t("lan not set", "Not set");
	if ($port) $port.textContent = String(port);
	if ($start) $start.style.display = running ? "none" : "";
	if ($stop) $stop.style.display = running ? "" : "none";

	if ($urls) {
		$urls.content = (
			<span className="lan-empty">{strings["loading..."] || "..."}</span>
		);
		const ips = running ? await getLanIps() : [];
		const urls = running
			? ["localhost", ...ips].map((ip) =>
					ip === "localhost"
						? `http://localhost:${port}/`
						: `http://${ip}:${port}/`,
				)
			: [];
		if (!urls.length) {
			$urls.content = (
				<span className="lan-empty">
					{t(
						"lan no urls",
						"Start the server to get URLs for other devices (same Wi-Fi/hotspot).",
					)}
				</span>
			);
			return;
		}
		$urls.content = urls.map((url) => (
			<div className="lan-url" data-url={url}>
				<span className="lan-url-text">{url}</span>
				<span
					className="icon codicon-copy"
					role="button"
					title={t("lan copy url", "Copy URL")}
					onclick={async (event) => {
						event.stopPropagation();
						try {
							await copyText(url);
							toast(t("copied", "Copied"), 1500);
						} catch {
							/* clipboard denied */
						}
					}}
				/>
			</div>
		));
	}
}
