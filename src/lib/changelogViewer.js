/**
 * Rendered in-app changelog (roadmap Batch U «Rendered in-app changelog»)
 * — fetches CHANGELOG.md from the repository main branch, extracts the
 * current version's section (shared parser with the release tooling,
 * utils/changelogSection) and opens it as an editor tab. Offline it still
 * opens whatever was fetched; failures surface a clear message.
 */

import fsOperation from "fileSystem";
import alert from "dialogs/alert";
import loader from "dialogs/loader";
import { ghApiGetText, ghToken } from "lib/ghRepos";
import { extractChangelogSection } from "utils/changelogSection";
import Url from "utils/Url";

const t = (key, fallback) => strings[key] || fallback;

export const CHANGELOG_RAW_URL =
	"https://raw.githubusercontent.com/carsaimz/xcoder/main/CHANGELOG.md";

/**
 * Current app version (BuildInfo is a cordova global).
 * @returns {string}
 */
export function appVersion() {
	return String(globalThis.BuildInfo?.version || "");
}

/**
 * Fetches the changelog markdown: native transport with token first
 * (works behind flaky mobile networks), plain fetch as fallback.
 * @returns {Promise<string>}
 */
export async function fetchChangelogText() {
	try {
		return await ghApiGetText(CHANGELOG_RAW_URL, ghToken());
	} catch {
		const res = await fetch(CHANGELOG_RAW_URL);
		if (!res.ok) throw new Error(`status ${res.status}`);
		return res.text();
	}
}

/**
 * Writes markdown text into the app cache and opens it as an editor tab.
 * @param {string} text
 * @param {string} name
 */
async function openAsEditorTab(text, name) {
	const fileUrl = Url.join(CACHE_STORAGE, name);
	const fs = fsOperation(fileUrl);
	if (await fs.exists()) {
		await fs.writeFile(text);
	} else {
		await fsOperation(CACHE_STORAGE).createFile(name, text);
	}
	const { default: openFile } = await import("lib/openFile");
	await openFile(fileUrl, { render: true });
}

/**
 * The «Changelog» flow (About page): current version's section highlighted
 * in a fresh editor tab; when the version section is unknown, the whole
 * changelog opens instead.
 * @returns {Promise<void>}
 */
export async function openChangelogFlow() {
	const hide = await loader.show();
	let markdown = "";
	try {
		markdown = await fetchChangelogText();
	} catch (error) {
		hide();
		alert(
			t("changelog", "Changelog"),
			`${t("changelog failed", "Could not load the changelog")}\n${
				error.message || error
			}`,
		);
		return;
	}
	hide();

	if (!markdown || !markdown.trim()) {
		alert(
			t("changelog", "Changelog"),
			t("changelog failed", "Could not load the changelog"),
		);
		return;
	}

	const version = appVersion();
	const section = version ? extractChangelogSection(markdown, version) : null;
	if (section) {
		await openAsEditorTab(
			`# Changelog ${version}\n\n${section}\n`,
			`changelog-${version}.md`,
		);
		return;
	}
	await openAsEditorTab(markdown, "changelog.md");
}
