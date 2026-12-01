/**
 * GitHub Pull Requests — list, view, create from the current branch,
 * merge, close/reopen and view the unified diff in the editor. Built on
 * ghApiGet/ghApiSend/ghApiGetText and wired into the Git sidebar app's
 * «⋯» menu.
 *
 * API surface: https://docs.github.com/rest/pulls
 */

import fsOperation from "fileSystem";
import toast from "components/toast";
import alert from "dialogs/alert";
import confirm from "dialogs/confirm";
import loader from "dialogs/loader";
import prompt from "dialogs/prompt";
import select from "dialogs/select";
import { ghApiGet, ghApiGetText, ghApiSend, ghToken } from "lib/ghRepos";
import * as git from "lib/git";
import settings from "lib/settings";
import Url from "utils/Url";

const t = (key, fallback) => strings[key] || fallback;

/**
 * Extracts "owner/repo" from a git remote URL (https, ssh, or short form).
 * @param {string} remoteUrl
 * @returns {string} "owner/repo" or "" when unparseable
 */
export function parseOwnerRepo(remoteUrl) {
	const raw = String(remoteUrl || "").trim();
	if (!raw) return "";
	let match = raw.match(/github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
	if (match) return `${match[1]}/${match[2]}`;
	return "";
}

/**
 * The GitHub repo the Git panel is talking about: parsed from the project
 * remote first, then the saved ghRepo setting, then the account picker.
 * @returns {Promise<string|null>} "owner/repo" or null when cancelled
 */
export async function resolveTargetRepo() {
	const remote = await git.remoteUrl(null).catch(() => "");
	let repo = parseOwnerRepo(remote);
	if (repo) return repo;

	repo = String(settings.value.ghRepo || "").replace(/\/+$/, "");
	if (repo && repo.includes("/")) return repo;

	const { chooseGhRepo } = await import("lib/ghRepos");
	const picked = await chooseGhRepo();
	if (!picked?.full_name) return null;
	return picked.full_name;
}

/**
 * Lists open pull requests of a repository (newest first).
 * @param {string} repo "owner/repo"
 * @param {string} [state] open|closed|all (defaults to open)
 * @returns {Promise<Array<object>>}
 */
export async function listGhPullRequests(repo, state = "open") {
	const token = ghToken();
	if (!token) {
		throw new Error(t("github token needed", "Sign in to use pull requests"));
	}
	const pulls = await ghApiGet(
		`https://api.github.com/repos/${repo}/pulls?state=${state}&per_page=50`,
		token,
	);
	return Array.isArray(pulls) ? pulls : [];
}

/**
 * Fetches one pull request.
 * @param {string} repo "owner/repo"
 * @param {number} number PR number
 * @returns {Promise<object>}
 */
export function getGhPullRequest(repo, number) {
	return ghApiGet(
		`https://api.github.com/repos/${repo}/pulls/${number}`,
		ghToken(),
	);
}

/**
 * Creates a pull request.
 * @param {string} repo "owner/repo"
 * @param {{head: string, base: string, title: string, body?: string, draft?: boolean}} pr
 * @returns {Promise<object>} created PR (has html_url, number)
 */
export function createGhPullRequest(repo, { head, base, title, body, draft }) {
	return ghApiSend(
		"POST",
		`https://api.github.com/repos/${repo}/pulls`,
		{ head, base, title, body: body || "", draft: Boolean(draft) },
		ghToken(),
	);
}

/**
 * Merges a pull request.
 * @param {string} repo "owner/repo"
 * @param {number} number PR number
 * @param {string} [method] merge|squash|rebase (defaults to merge)
 * @returns {Promise<object>}
 */
export function mergeGhPullRequest(repo, number, method = "merge") {
	return ghApiSend(
		"PUT",
		`https://api.github.com/repos/${repo}/pulls/${number}/merge`,
		{ merge_method: method },
		ghToken(),
	);
}

/**
 * Closes or reopens a pull request.
 * @param {string} repo "owner/repo"
 * @param {number} number PR number
 * @param {string} state "closed" | "open"
 * @returns {Promise<object>}
 */
export function setGhPullRequestState(repo, number, state) {
	return ghApiSend(
		"PATCH",
		`https://api.github.com/repos/${repo}/pulls/${number}`,
		{ state },
		ghToken(),
	);
}

/**
 * The unified diff of a pull request (github.com .diff endpoint).
 * @param {string} repo "owner/repo"
 * @param {number} number PR number
 * @returns {Promise<string>}
 */
export async function fetchGhPullRequestDiff(repo, number) {
	return ghApiGetText(
		`https://github.com/${repo}/pull/${number}.diff`,
		ghToken(),
	);
}

/**
 * Default branch of a repository.
 * @param {string} repo "owner/repo"
 * @returns {Promise<string>}
 */
export async function fetchDefaultBranch(repo) {
	try {
		const info = await ghApiGet(
			`https://api.github.com/repos/${repo}`,
			ghToken(),
		);
		return info?.default_branch || "main";
	} catch {
		return settings.value.ghBranch || "main";
	}
}

/**
 * Saves a diff to the app cache and opens it in the editor.
 * @param {string} diffText unified diff text
 * @param {string} name file name suffix (e.g. "pr-12")
 */
async function openDiffInEditor(diffText, name) {
	const fileName = `${name}.diff`;
	const fileUrl = Url.join(CACHE_STORAGE, fileName);
	const fs = fsOperation(fileUrl);
	if (await fs.exists()) {
		await fs.writeFile(diffText);
	} else {
		await fsOperation(CACHE_STORAGE).createFile(fileName, diffText);
	}
	const { default: openFile } = await import("lib/openFile");
	await openFile(fileUrl, { render: true });
}

/**
 * Human-readable PR details block (alert body).
 * @param {object} pr
 * @param {string} repo "owner/repo"
 * @returns {string}
 */
function prDetailsText(pr, repo) {
	const lines = [
		`${pr.state?.toUpperCase?.() || "?"} • ${t("prs number", "PR")} #${pr.number}`,
		"",
		pr.title || "",
		"",
		`${pr.user?.login || "?"}`,
		`${pr.head?.ref || "?"} → ${pr.base?.ref || "?"}`,
		`${pr.created_at ? String(pr.created_at).slice(0, 10) : ""}`,
	];
	if (pr.body) lines.push("", String(pr.body).slice(0, 500));
	if (pr.mergeable === false)
		lines.push("", t("prs conflicts", "⚠ Has merge conflicts"));
	return lines.join("\n");
}

/**
 * Actions on one pull request.
 * @param {object} pr PR from the API
 * @param {string} repo "owner/repo"
 * @returns {Promise<void>}
 */
export async function prActionsFlow(pr, repo) {
	const isOpen = pr.state === "open";
	const options = [
		{ value: "details", text: t("prs details", "View details"), icon: "info" },
		{
			value: "diff",
			text: t("prs view diff", "View diff (unified)"),
			icon: "cod:diff",
		},
		{ value: "copy", text: t("prs copy url", "Copy PR URL"), icon: "copy" },
	];
	if (isOpen) {
		options.push(
			{
				value: "merge",
				text: t("prs merge", "Merge pull request…"),
				icon: "check",
			},
			{
				value: "close",
				text: t("prs close", "Close pull request"),
				icon: "close",
			},
		);
	} else {
		options.push({
			value: "reopen",
			text: t("prs reopen", "Reopen pull request"),
			icon: "refresh",
		});
	}
	options.push({
		value: "browser",
		text: t("gists open in browser", "Open in browser"),
		icon: "public",
	});

	const choice = await select(
		`#${pr.number} ${pr.title || ""}`.trim().slice(0, 60),
		options,
	);
	if (!choice) return;

	const hide = await loader.show();
	try {
		switch (choice) {
			case "details": {
				const fresh = await getGhPullRequest(repo, pr.number);
				hide();
				await alert(`#${pr.number}`, prDetailsText(fresh, repo));
				return;
			}
			case "diff": {
				const text = await fetchGhPullRequestDiff(repo, pr.number);
				hide();
				await openDiffInEditor(text || "", `pr-${pr.number}`);
				return;
			}
			case "copy": {
				const { copyText } = await import("utils/clipboard");
				await copyText(pr.html_url || "");
				hide();
				toast(t("copied", "Copied"), 1500);
				return;
			}
			case "merge": {
				const method = await select(t("prs merge method", "Merge method"), [
					[
						"merge",
						t("prs merge method merge", "Merge (keep all commits)"),
						"cod:git-merge",
					],
					[
						"squash",
						t("prs merge method squash", "Squash (one commit)"),
						"cod:collapse-all",
					],
					["rebase", t("prs merge method rebase", "Rebase"), "cod:git-commit"],
				]);
				if (!method) return;
				const result = await mergeGhPullRequest(repo, pr.number, method);
				hide();
				toast(
					result?.merged
						? `${t("prs merged", "PR merged")}: ${result.sha?.slice?.(0, 7) || ""}`
						: t("prs merge failed", "Merge failed"),
					3000,
				);
				return;
			}
			case "close": {
				await setGhPullRequestState(repo, pr.number, "closed");
				hide();
				toast(t("prs closed", "PR closed"), 2000);
				return;
			}
			case "reopen": {
				await setGhPullRequestState(repo, pr.number, "open");
				hide();
				toast(t("prs reopened", "PR reopened"), 2000);
				return;
			}
			case "browser": {
				hide();
				system.openInBrowser(pr.html_url);
				return;
			}
			default:
				return;
		}
	} catch (error) {
		hide();
		alert(t("pull requests", "Pull requests"), String(error.message || error));
	}
}

/**
 * Creates a pull request from the current project branch.
 * @param {string} repo "owner/repo"
 * @returns {Promise<void>}
 */
export async function createPullRequestFlow(repo) {
	const branch = await git.currentBranch(null).catch(() => "");
	const base = await fetchDefaultBranch(repo);
	if (!branch) {
		alert(
			t("pull requests", "Pull requests"),
			t("prs no branch", "No current branch — commit first"),
		);
		return;
	}
	if (branch === base) {
		const ok = await confirm(
			t("prs create", "Create pull request"),
			`${t("prs same branch", "Current branch equals the base branch. Continue?")} (${base})`,
		);
		if (!ok) return;
	}

	const head = await prompt(
		t("prs head branch", "Head branch"),
		branch,
		"text",
	);
	if (!head) return;
	const baseBranch = await prompt(
		t("prs base branch", "Base branch"),
		base,
		"text",
	);
	if (!baseBranch) return;

	const lastCommit = await git.log(null, { depth: 1 }).catch(() => []);
	const defaultTitle = lastCommit[0]?.message || `${head} → ${baseBranch}`;
	const title = await prompt(t("prs title", "PR title"), defaultTitle, "text");
	if (!title) return;
	const body = await prompt(
		t("prs body", "Description (optional)"),
		"",
		"text",
	);
	if (body === null) return;

	const hide = await loader.show();
	try {
		const pr = await createGhPullRequest(repo, {
			head: String(head).trim(),
			base: String(baseBranch).trim(),
			title: String(title).trim(),
			body: String(body || ""),
		});
		hide();
		const { copyText } = await import("utils/clipboard");
		await copyText(pr?.html_url || "");
		toast(
			`${t("prs created", "PR created")} #${pr?.number || ""}: ${pr?.html_url || ""}`,
			4000,
		);
	} catch (error) {
		hide();
		alert(t("pull requests", "Pull requests"), String(error.message || error));
	}
}

/**
 * The «Pull requests…» entry point of the Git app.
 * @returns {Promise<void>}
 */
export async function pullRequestsFlow() {
	if (!ghToken()) {
		toast(
			t("github token needed", "Sign in to GitHub to use pull requests"),
			3000,
		);
		return;
	}

	const repo = await resolveTargetRepo();
	if (!repo) return;

	const options = [
		{
			value: "list",
			text: t("prs list", "Open pull requests…"),
			icon: "cod:git-pull-request",
		},
		{
			value: "create",
			text: t("prs create", "Create pull request…"),
			icon: "add",
		},
	];
	const choice = await select(
		`${repo}: ${t("pull requests", "Pull requests")}`,
		options,
	);
	if (!choice) return;

	if (choice === "create") {
		await createPullRequestFlow(repo);
		return;
	}

	const hide = await loader.show();
	let pulls = [];
	try {
		pulls = await listGhPullRequests(repo);
	} catch (error) {
		hide();
		alert(t("pull requests", "Pull requests"), String(error.message || error));
		return;
	}
	hide();

	if (!pulls.length) {
		toast(t("prs empty", "No open pull requests"), 3000);
		return;
	}

	const optionsList = pulls
		.slice(0, 50)
		.map((pr) => [
			pr.number,
			`#${pr.number} ${pr.title || ""}`.slice(0, 70),
			"cod:git-pull-request",
		]);
	const pickedNumber = await select(
		`${repo} — ${t("prs list", "Open pull requests")}`,
		optionsList,
	);
	if (!pickedNumber) return;

	const pr = pulls.find((item) => item.number === pickedNumber);
	if (pr) await prActionsFlow(pr, repo);
}
