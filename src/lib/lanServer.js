/**
 * LAN server — serves the workspace (or the app Downloads folder) as a
 * small website reachable from other devices on the same Wi-Fi/hotspot.
 *
 * Built on the in-tree cordova-plugin-server (NanoHTTPD) that also powers
 * the preview: `CreateServer` binds ALL interfaces, so a plain phone can
 * expose a project at http://<device-ip>:8123/ for a laptop or a second
 * phone. Files are streamed by the Java side ({path} responses keep range
 * requests working for video/pdf); directories get a styled listing.
 *
 * The page UI lives in pages/lanServer.js — this module is transport only.
 */

import fsOperation from "fileSystem";
import toast from "components/toast";
import settings from "lib/settings";
import mimeType from "mime-types";
import Url from "utils/Url";

const t = (key, fallback) => strings[key] || fallback;

const DEFAULT_PORT = 8123;

/** @type {ReturnType<typeof CreateServer> | null} active NanoHTTPD handle */
let webServer = null;
/** @type {string|null} folder URL currently served */
let servingRoot = null;
/** @type {number} active port */
let servingPort = DEFAULT_PORT;

/** The folder served right now (null when stopped). */
export function getLanRoot() {
	return servingRoot;
}

/** The port the server listens on right now. */
export function getLanPort() {
	return servingPort;
}

/** Whether the LAN server is running. */
export function isLanServerRunning() {
	return Boolean(webServer && servingRoot);
}

/**
 * Site-local IPv4 addresses of the device (native Server.getIps).
 * @returns {Promise<string[]>}
 */
export function getLanIps() {
	return new Promise((resolve) => {
		if (typeof cordova === "undefined" || typeof cordova.exec !== "function") {
			resolve([]);
			return;
		}
		cordova.exec(
			(ips) => resolve(Array.isArray(ips) ? ips.map(String) : []),
			() => resolve([]),
			"Server",
			"getIps",
			[],
		);
	});
}

/** Saved port (settings.lanServerPort, clamped to 1024-65535). */
export function savedLanPort() {
	const port = Number(settings.value.lanServerPort || DEFAULT_PORT);
	if (!Number.isFinite(port) || port < 1024 || port > 65535)
		return DEFAULT_PORT;
	return port;
}

/** Saved root folder URL (settings.lanServerRoot or ""). */
export function savedLanRoot() {
	return String(settings.value.lanServerRoot || "");
}

/**
 * Starts the LAN server on `rootUrl`. Bound to all interfaces — every
 * device in the network can browse the folder.
 * @param {string} rootUrl folder URL to serve
 * @param {number} [port]
 * @returns {Promise<{root: string, port: number, ips: string[]}>}
 */
export async function startLanServer(rootUrl, port) {
	if (webServer) {
		throw new Error(t("lan already running", "LAN server is already running"));
	}
	const root = String(rootUrl || "").replace(/\/+$/, "");
	if (!root) {
		throw new Error(t("lan no root", "Choose a folder to serve"));
	}
	servingPort = Number(port) || savedLanPort();
	servingRoot = root;

	webServer = CreateServer(servingPort, undefined, (error) => {
		// port clash — the preview treats "already running" as success and
		// retries on port+1; for LAN we surface it and stop
		console.error("lanServer:", error);
		stopLanServer().catch(() => {});
	});
	webServer.setOnRequestHandler(async (request) => {
		try {
			await handleRequest(request);
		} catch (error) {
			console.error("lanServer handler:", error);
		}
	});

	const ips = await getLanIps();
	return { root, port: servingPort, ips };
}

/**
 * Stops the LAN server (safe to call when not running).
 * @returns {Promise<void>}
 */
export async function stopLanServer() {
	const server = webServer;
	webServer = null;
	servingRoot = null;
	if (server) {
		try {
			server.stop();
		} catch (error) {
			console.error("lanServer stop:", error);
		}
	}
}

/**
 * Rejects `..` segments — the server must never escape the root. Empty
 * segments (trailing slashes, repeated slashes) are harmless after
 * Url.join normalization.
 * @param {string} relPath request path without leading slash
 * @returns {boolean} safe
 */
export function isSafeRelativePath(relPath) {
	return String(relPath || "")
		.split("/")
		.every((segment) => segment !== "..");
}

/**
 * Resolves a request path to a URL inside the served root.
 * @param {string} relPath request path without leading slash
 * @param {string} root served root
 * @returns {string} absolute file/folder URL
 */
export function resolveInsideRoot(relPath, root) {
	return Url.join(root, String(relPath || ""));
}

/**
 * HTML-escapes text for the listing page.
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
	return String(text)
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}

/**
 * Formats a byte count for the listing.
 * @param {number} bytes
 * @returns {string}
 */
function fmtSize(bytes) {
	const n = Number(bytes || 0);
	if (n < 1024) return `${n} B`;
	if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
	if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
	return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Builds the directory listing page served to other devices.
 * Kept readable without external CSS — one <style> block.
 * @param {string} dirUrl folder being listed
 * @param {string} root served root
 * @param {{name: string, url: string, isDir: boolean, size: number}[]} entries
 * @returns {string} HTML
 */
export function buildListingHtml(dirUrl, root, entries) {
	const rel = String(dirUrl).startsWith(String(root))
		? String(dirUrl).slice(String(root).length) || "/"
		: "/";
	const sorted = [...entries].sort((a, b) => {
		if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
		return a.name.localeCompare(b.name);
	});
	const rows = sorted
		.map((entry) => {
			const href = `./${encodeURIComponent(entry.name)}${entry.isDir ? "/" : ""}`;
			const kind = entry.isDir ? "📁" : "📄";
			const size = entry.isDir ? "—" : fmtSize(entry.size);
			return (
				`<tr><td><a href="${href}">${kind} ${escapeHtml(entry.name)}</a></td>` +
				`<td class="s">${entry.isDir ? "dir" : "file"}</td><td class="s">${size}</td></tr>`
			);
		})
		.join("\n");
	const parentHref = rel !== "/" ? "../" : null;
	return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(rel)} — XCoder LAN</title>
<style>
:root{color-scheme:dark}body{font-family:system-ui,sans-serif;background:#181818;color:#ccc;margin:24px;max-width:860px}
h1{font-size:15px;color:#9cdcfe;word-break:break-all}table{border-collapse:collapse;width:100%}
td{padding:6px 10px;border-bottom:1px solid #2d2d2d;font-size:14px}a{color:#4daafc;text-decoration:none;word-break:break-all}
td.s{color:#808080;font-size:12px;white-space:nowrap}.p{color:#808080;font-size:13px}
</style></head><body>
<h1>XCoder • ${escapeHtml(rel)}</h1>
${parentHref ? `<p class="p"><a href="${parentHref}">⬆ ../</a></p>` : '<p class="p">XCoder LAN server</p>'}
<table>${rows}</table>
</body></html>`;
}

/**
 * Sends a plain text/HTML response.
 * @param {string} requestId
 * @param {number} status
 * @param {string} body
 * @param {string} mimeTypeValue
 */
function sendText(requestId, status, body, mimeTypeValue) {
	webServer?.send(requestId, {
		status,
		body,
		headers: { "Content-Type": mimeTypeValue },
	});
}

/**
 * Sends a file by streaming it from the Java side ({path} response —
 * same strategy as lib/run.js sendFile, keeps range requests working).
 * @param {string} requestId
 * @param {string} fileUrl
 */
async function sendFile(requestId, fileUrl) {
	let path = fileUrl;
	const protocol = Url.getProtocol(path);
	if (protocol === "content:") {
		path = await new Promise((resolve, reject) => {
			if (typeof sdcard !== "undefined" && sdcard?.formatUri) {
				sdcard.formatUri(path, resolve, reject);
			} else {
				resolve(path);
			}
		});
	}
	const type = mimeType.lookup(path) || "application/octet-stream";
	webServer?.send(requestId, {
		status: 200,
		path,
		headers: { "Content-Type": type },
	});
}

/**
 * Sends a 404 page.
 * @param {string} requestId
 */
function sendNotFound(requestId) {
	sendText(
		requestId,
		404,
		`<!doctype html><meta charset="utf-8"><body style="background:#181818;color:#ccc;font-family:system-ui"><p style="margin:24px">404 — ${t("lan not found", "File not found")}</p></body>`,
		"text/html; charset=utf-8",
	);
}

/**
 * The LAN request handler: maps /path to the served root, serves files
 * with proper MIME types and directories with a listing page.
 * @param {{requestId: string, path: string}} request
 */
async function handleRequest(request) {
	const requestId = request.requestId;
	const rawPath = String(request.path || "/");
	let relPath = rawPath.replace(/^\//, "");
	try {
		relPath = decodeURIComponent(relPath);
	} catch {
		/* keep raw on malformed escapes */
	}
	const target = resolveInsideRoot(relPath, servingRoot);

	// traversal guard — resolveInsideRoot + this check keep every lookup
	// inside the served folder
	if (!isSafeRelativePath(relPath)) {
		sendText(requestId, 403, "403", "text/plain");
		return;
	}

	const fs = fsOperation(target);
	let stat = null;
	try {
		stat = await fs.stat();
	} catch {
		/* missing — handled below */
	}

	if (!stat) {
		// extensionless path may map to a folder (index.html inside)
		const indexUrl = Url.join(target, "index.html");
		if (await fsOperation(indexUrl).exists()) {
			await sendFile(requestId, indexUrl);
			return;
		}
		sendNotFound(requestId);
		return;
	}

	if (stat.isDirectory) {
		// directory request: listing page (or index.html when present)
		const indexUrl = Url.join(target, "index.html");
		if (await fsOperation(indexUrl).exists()) {
			await sendFile(requestId, indexUrl);
			return;
		}
		const children = (await fs.lsDir()) || [];
		const entries = await Promise.all(
			children.map(async (child) => {
				const childUrl = child.url || Url.join(target, child.name);
				let size = 0;
				if (!child.isDirectory) {
					try {
						size = Number((await fsOperation(childUrl).stat())?.size || 0);
					} catch {
						/* cosmetic */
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
		sendText(
			requestId,
			200,
			buildListingHtml(target, servingRoot, entries),
			"text/html; charset=utf-8",
		);
		return;
	}

	await sendFile(requestId, target);
}

/**
 * Restarts with the last saved root (used by the page on boot).
 * @returns {Promise<{root: string, port: number, ips: string[]} | null>}
 */
export async function resumeLanServer() {
	const root = savedLanRoot();
	if (!root || webServer) return null;
	try {
		if (!(await fsOperation(root).exists())) return null;
	} catch {
		return null;
	}
	return startLanServer(root, savedLanPort());
}

/** Toast helper used by the page (kept here so both share wording). */
export function toastLan(message) {
	toast(message, 3000);
}
