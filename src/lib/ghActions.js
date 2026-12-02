/**
 * GitHub Actions — recent workflow runs of the resolved repository with
 * status labels, details and re-run. Built on ghApiGet/ghApiSend (same
 * native transport as the rest of the GitHub integration) and wired into
 * the Git sidebar app's «⋯» menu (roadmap Batch G «Status das GitHub
 * Actions»).
 *
 * API surface: https://docs.github.com/rest/actions/workflow-runs
 */

import toast from "components/toast";
import alert from "dialogs/alert";
import confirm from "dialogs/confirm";
import loader from "dialogs/loader";
import select from "dialogs/select";
import { resolveTargetRepo } from "lib/ghPullRequests";
import { ghApiGet, ghApiSend, ghToken } from "lib/ghRepos";

const t = (key, fallback) => strings[key] || fallback;

/**
 * Short state label of a workflow run (VS Code-like: the run is building,
 * green or red). Prefer the conclusion once the run finished.
 * @param {object} run
 * @returns {string} queued|in progress|success|failure|cancelled|…
 */
export function workflowRunLabel(run) {
	const status = String(run?.status || "").toLowerCase();
	const conclusion = String(run?.conclusion || "").toLowerCase();
	if (status === "in_progress") return "in progress";
	if (status && status !== "completed") return status;
	if (conclusion) return conclusion;
	return status || "?";
}

/**
 * Icon for a run state (material icon names available in the app).
 * @param {object} run
 * @returns {string}
 */
export function workflowRunIcon(run) {
	const label = workflowRunLabel(run);
	if (label === "success") return "check";
	if (
		label === "failure" ||
		label === "timed_out" ||
		label === "startup_failure" ||
		label === "action_required"
	) {
		return "error";
	}
	if (label === "cancelled" || label === "skipped" || label === "neutral") {
		return "close";
	}
	if (label === "in progress" || label === "queued" || label === "pending") {
		return "hourglass_empty";
	}
	return "info";
}

/**
 * Lists recent workflow runs of a repository (newest first).
 * @param {string} repo "owner/repo"
 * @param {number} [perPage]
 * @returns {Promise<Array<object>>}
 */
export async function listGhWorkflowRuns(repo, perPage = 20) {
	const token = ghToken();
	if (!token) {
		throw new Error(t("github token needed", "Sign in to use GitHub Actions"));
	}
	const res = await ghApiGet(
		`https://api.github.com/repos/${repo}/actions/runs?per_page=${perPage}`,
		token,
	);
	return Array.isArray(res?.workflow_runs) ? res.workflow_runs : [];
}

/**
 * Re-runs a finished workflow run.
 * @param {string} repo "owner/repo"
 * @param {number} runId
 * @returns {Promise<object>}
 */
export function rerunGhWorkflowRun(repo, runId) {
	return ghApiSend(
		"POST",
		`https://api.github.com/repos/${repo}/actions/runs/${runId}/rerun`,
		{},
		ghToken(),
	);
}

/**
 * One-row label used by the run picker.
 * @param {object} run
 * @returns {string}
 */
function runRowLabel(run) {
	const name =
		run?.name || run?.display_title || run?.head_commit?.message || "?";
	const branch = run?.head_branch ? ` (${run.head_branch})` : "";
	return `${workflowRunLabel(run)} • #${run?.run_number ?? "?"} ${String(name).slice(0, 60)}${branch}`;
}

/**
 * Multi-line details of one run (alert body).
 * @param {object} run
 * @returns {string}
 */
function runDetailsText(run) {
	const lines = [
		`${workflowRunLabel(run)} • #${run?.run_number ?? "?"}`,
		"",
		run?.name || run?.display_title || "",
		`${run?.event || ""} → ${run?.head_branch || ""}`,
		run?.actor?.login ? `@${run.actor.login}` : "",
		run?.head_commit?.message
			? String(run.head_commit.message).slice(0, 300)
			: "",
		run?.created_at
			? String(run.created_at).slice(0, 19).replace("T", " ")
			: "",
	];
	return lines
		.filter((line) => line !== undefined)
		.join("\n")
		.trim();
}

/**
 * Actions on one workflow run (details / re-run / copy URL / browser).
 * @param {object} run
 * @param {string} repo "owner/repo"
 * @returns {Promise<void>}
 */
export async function workflowRunActionsFlow(run, repo) {
	const canRerun = String(run?.status || "") === "completed";
	const options = [
		{ value: "details", text: t("prs details", "View details"), icon: "info" },
	];
	if (canRerun) {
		options.push({
			value: "rerun",
			text: t("actions rerun", "Re-run workflow"),
			icon: "refresh",
		});
	}
	options.push(
		{
			value: "copy",
			text: t("actions copy url", "Copy run URL"),
			icon: "copy",
		},
		{
			value: "browser",
			text: t("gists open in browser", "Open in browser"),
			icon: "public",
		},
	);

	const choice = await select(runRowLabel(run), options);
	if (!choice) return;

	try {
		switch (choice) {
			case "details":
				await alert(`#${run?.run_number ?? "?"}`, runDetailsText(run));
				break;
			case "rerun": {
				const ok = await confirm(
					t("actions rerun", "Re-run workflow"),
					runRowLabel(run),
				);
				if (!ok) return;
				const hide = await loader.show();
				try {
					await rerunGhWorkflowRun(repo, run.id);
				} finally {
					hide();
				}
				toast(t("actions rerun started", "Re-run requested"), 2500);
				break;
			}
			case "copy": {
				const { copyText } = await import("utils/clipboard");
				await copyText(run?.html_url || "");
				toast(t("copied", "Copied"), 1500);
				break;
			}
			case "browser":
				system.openInBrowser(run?.html_url);
				break;
			default:
				break;
		}
	} catch (error) {
		alert(
			t("git gh actions", "GitHub Actions"),
			String(error.message || error),
		);
	}
}

/**
 * The «GitHub Actions…» entry point of the Git app: resolve the target
 * repository, list the recent runs and let the user act on one.
 * @returns {Promise<void>}
 */
export async function ghActionsFlow() {
	if (!ghToken()) {
		toast(
			t("github token needed", "Sign in to GitHub to use GitHub Actions"),
			3000,
		);
		return;
	}

	const repo = await resolveTargetRepo();
	if (!repo) return;

	const hide = await loader.show();
	let runs = [];
	try {
		runs = await listGhWorkflowRuns(repo);
	} catch (error) {
		hide();
		alert(
			t("git gh actions", "GitHub Actions"),
			String(error.message || error),
		);
		return;
	}
	hide();

	if (!runs.length) {
		toast(t("actions empty", "No workflow runs found"), 3000);
		return;
	}

	const picked = await select(
		`${repo} — ${t("actions list", "Recent workflow runs")}`,
		runs
			.slice(0, 50)
			.map((run) => [run.id, runRowLabel(run), workflowRunIcon(run)]),
	);
	if (!picked) return;

	const run = runs.find((item) => String(item.id) === String(picked));
	if (run) await workflowRunActionsFlow(run, repo);
}
