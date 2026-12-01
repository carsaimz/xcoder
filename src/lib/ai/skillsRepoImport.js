/**
 * Batch skill import from a GitHub repository («importar skills em lote
 * de um repositório» — roadmap). Accepts `owner/repo`, a github.com URL,
 * or `owner/repo/path`, then lists every skill candidate at that path:
 *
 *  - flat layout: every `*.md` file in the folder is a skill;
 *  - nested layout: every subfolder containing a `SKILL.md` is one skill
 *    (the folder name becomes the skill name — the standard skills repo
 *    convention, e.g. anthropics/skills).
 *
 * Files are fetched from raw.githubusercontent.com and saved through
 * saveImportedSkill (public repos need no token; the session token is
 * used when present so private repos work too).
 */
import { parseSkillMarkdown, slugify } from "lib/ai/skills";
import { saveImportedSkill } from "lib/ai/skillsStorage";
import { ghApiGet, ghApiGetText } from "lib/ghRepos";

const API_BASE = "https://api.github.com/repos";
const RAW_BASE = "https://raw.githubusercontent.com";

/**
 * Parses a repository reference into {owner, repo, path}.
 * Accepted shapes:
 *   - owner/repo
 *   - owner/repo/sub/dir
 *   - https://github.com/owner/repo
 *   - https://github.com/owner/repo/tree/branch/sub/dir
 *   - https://github.com/owner/repo/blob/branch/sub/dir/file.md
 * @param {string} input
 * @returns {{owner: string, repo: string, path: string} | null}
 */
export function parseRepoSkillPath(input) {
	const raw = String(input || "").trim();
	if (!raw) return null;
	let rest = raw;
	if (/^https?:\/\/(www\.)?github\.com\//i.test(rest)) {
		rest = rest.replace(/^https?:\/\/(www\.)?github\.com\//i, "");
	} else if (!/^[\w.-]+\/[\w.-]+/.test(rest)) {
		return null;
	}
	const segments = rest.split(/[?#]/)[0].split("/").filter(Boolean);
	if (segments.length < 2) return null;
	const [owner, repo, ...tail] = segments.map((segment) =>
		decodeURIComponent(segment),
	);
	let path = "";
	if (tail.length) {
		// drop "tree"/"blob" and the branch segment of web URLs
		if (tail[0] === "tree" || tail[0] === "blob") {
			path = tail.slice(2).join("/");
		} else {
			path = tail.join("/");
		}
	}
	if (/\.md$/i.test(path)) {
		// a direct .md link — import its parent folder
		path = path.replace(/\/[^/]+$/, "");
	}
	return {
		owner,
		repo: repo.replace(/\.git$/i, ""),
		path: path.replace(/^\/+|\/+$/g, ""),
	};
}

/**
 * Raw URL of a file inside the parsed repo reference.
 * @param {{owner: string, repo: string}} ref
 * @param {string} filePath repo-relative path
 * @returns {string}
 */
export function rawFileUrl(ref, filePath) {
	const clean = String(filePath || "").replace(/^\/+/, "");
	return `${RAW_BASE}/${ref.owner}/${ref.repo}/HEAD/${clean}`;
}

/**
 * Lists the skill candidates of one folder via the GitHub contents API.
 * Flat `*.md` files plus subfolders that hold a `SKILL.md`.
 * @param {{owner: string, repo: string, path: string}} ref
 * @param {{apiGet?: Function}} [io] injectable fetch for tests
 * @returns {Promise<Array<{name: string, path: string, folder: string}>>}
 */
export async function listRepoSkillCandidates(ref, io = {}) {
	const apiGet = io.apiGet || ghApiGet;
	const url = `${API_BASE}/${ref.owner}/${ref.repo}/contents/${ref.path}`;
	const entries = await apiGet(url);
	if (!Array.isArray(entries)) {
		throw new Error("unexpected contents response");
	}

	const candidates = [];
	const subfolders = [];
	for (const entry of entries) {
		if (entry.type === "file" && /\.md$/i.test(entry.name || "")) {
			if (/^SKILL\.md$/i.test(entry.name)) continue; // handled by folder pass
			candidates.push({
				name: slugify(entry.name.replace(/\.md$/i, "")) || entry.name,
				path: entry.path,
				folder: ref.path || "/",
			});
		} else if (entry.type === "dir") {
			subfolders.push(entry);
		}
	}

	// nested convention: <folder>/SKILL.md
	await Promise.all(
		subfolders.map(async (folder) => {
			try {
				const folderEntries = await apiGet(
					`${API_BASE}/${ref.owner}/${ref.repo}/contents/${folder.path}`,
				);
				if (Array.isArray(folderEntries)) {
					const hasSkill = folderEntries.some((item) =>
						/^SKILL\.md$/i.test(item.name || ""),
					);
					if (hasSkill) {
						candidates.push({
							name: slugify(folder.name) || folder.name,
							path: `${folder.path}/SKILL.md`,
							folder: folder.path,
						});
					}
				}
			} catch {
				/* unreadable subfolder — skipped */
			}
		}),
	);

	// stable, de-duplicated order
	const seen = new Set();
	return candidates.filter((candidate) => {
		if (seen.has(candidate.path)) return false;
		seen.add(candidate.path);
		return true;
	});
}

/**
 * Downloads and saves one candidate; returns the saved skill name
 * (null when the file has no recognizable skill header — the raw
 * markdown is still saved with the folder-derived name).
 * @param {{name: string, path: string}} candidate
 * @param {{ref: object, getText?: Function}} io
 * @returns {Promise<string>}
 */
export async function importRepoSkill(candidate, io) {
	const getText = io.getText || ghApiGetText;
	const raw = await getText(rawFileUrl(io.ref, candidate.path));
	const parsed = parseSkillMarkdown(raw, candidate.name);
	const name =
		(parsed?.name && parsed.name !== "skill" ? slugify(parsed.name) : "") ||
		candidate.name ||
		"skill";
	await saveImportedSkill(`${name}.md`, raw);
	return name;
}

/**
 * Imports every candidate; per-file failures are collected, never fatal.
 * @param {string} input repo reference typed by the user
 * @param {{apiGet?: Function, getText?: Function}} [io]
 * @returns {Promise<{imported: string[], failed: Array<{path: string, error: string}>, ref: object}>}
 */
export async function importSkillsFromRepo(input, io = {}) {
	const ref = parseRepoSkillPath(input);
	if (!ref) {
		throw new Error("invalid repo reference");
	}
	const candidates = await listRepoSkillCandidates(ref, io);
	const imported = [];
	const failed = [];
	for (const candidate of candidates) {
		try {
			imported.push(
				await importRepoSkill(candidate, { ref, getText: io.getText }),
			);
		} catch (error) {
			failed.push({
				path: candidate.path,
				error: String(error?.message || error),
			});
		}
	}
	return { imported, failed, ref, total: candidates.length };
}
