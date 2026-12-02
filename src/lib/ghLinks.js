/**
 * GitHub web IDE deep links (roadmap Batch X «Codespaces deep link») —
 * open the repository the Git panel is talking about in github.dev (the
 * VS Code-in-the-browser editor) or spin a Codespace from it. Handy when
 * the phone is not enough: heavy builds, terminal tools, extensions.
 */

import toast from "components/toast";
import { resolveTargetRepo } from "lib/ghPullRequests";

const t = (key, fallback) => strings[key] || fallback;

/**
 * Web IDE URL for a repository.
 * @param {string} repo "owner/repo" (accepts trailing ".git" and slashes)
 * @param {"dev"|"codespaces"} [kind]
 * @returns {string} full https URL, or "" when repo is empty
 */
export function webIdeUrl(repo, kind = "dev") {
	const clean = String(repo || "")
		.trim()
		.replace(/\/+$/, "")
		.replace(/\.git$/i, "");
	if (!clean) return "";
	if (kind === "codespaces") return `https://codespaces.new/${clean}`;
	return `https://github.dev/${clean}`;
}

/**
 * Asks for confirmation, resolves the target repository (remote → saved
 * repo → picker) and opens the chosen web IDE in the system browser.
 * @param {"dev"|"codespaces"} [kind]
 * @returns {Promise<void>}
 */
export async function openWebIdeFlow(kind = "dev") {
	const repo = await resolveTargetRepo();
	if (!repo) return;
	const url = webIdeUrl(repo, kind);
	if (!url) return;
	const { copyText } = await import("utils/clipboard");
	try {
		await copyText(url);
	} catch {
		/* clipboard is a bonus here — opening the browser is the point */
	}
	system.openInBrowser(url);
	toast(t("copied", "Copied"), 1200);
}
