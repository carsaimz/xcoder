// GitHub Actions (lib/ghActions) — v1.8.53: recent workflow runs with
// status labels, details and re-run on top of ghApiGet/ghApiSend. Pins
// endpoint shapes, state mapping and the token guard.
import assert from "node:assert/strict";
import { beforeEach, describe, expect, test, vi } from "vitest";

globalThis.strings = globalThis.strings || {};

const state = vi.hoisted(() => ({
  calls: [],
  token: "tok-actions",
  repo: "carsaimz/xcoder",
  runsPayload: undefined,
  selectQueue: [],
  confirmValue: true,
}));

vi.mock("components/toast", () => ({
  default: (message) => {
    state.toasts = state.toasts || [];
    state.toasts.push(message);
  },
}));
vi.mock("dialogs/alert", () => ({
  default: async (title, body) => {
    state.alerts = state.alerts || [];
    state.alerts.push({ title, body });
  },
}));
vi.mock("dialogs/confirm", () => ({
  default: async () => state.confirmValue,
}));
vi.mock("dialogs/loader", () => ({
  default: { show: async () => async () => {} },
}));
vi.mock("dialogs/select", () => ({
  default: async () => (state.selectQueue || []).shift(),
}));
vi.mock("lib/ghPullRequests", () => ({
  resolveTargetRepo: async () => state.repo,
}));
vi.mock("lib/ghRepos", () => ({
  ghToken: () => state.token,
  ghApiGet: async (url, token) => {
    state.calls.push({ kind: "GET", url, token });
    if (state.runsPayload !== undefined) return state.runsPayload;
    return {
      workflow_runs: [
        { id: 11, status: "completed", conclusion: "success", run_number: 7, name: "CI", head_branch: "main" },
        { id: 12, status: "in_progress", conclusion: null, run_number: 8, name: "CI", head_branch: "work26" },
      ],
    };
  },
  ghApiSend: async (method, url, body, token) => {
    state.calls.push({ kind: method, url, body, token });
    return {};
  },
}));

import {
  ghActionsFlow,
  listGhWorkflowRuns,
  rerunGhWorkflowRun,
  workflowRunIcon,
  workflowRunLabel,
} from "lib/ghActions";

beforeEach(() => {
  state.calls = [];
  state.toasts = [];
  state.alerts = [];
  state.token = "tok-actions";
  state.repo = "carsaimz/xcoder";
  state.runsPayload = undefined;
  state.selectQueue = [];
  state.confirmValue = true;
});

describe("workflowRunLabel maps run state", () => {
  test("in progress while building", () => {
    assert.equal(workflowRunLabel({ status: "in_progress" }), "in progress");
  });

  test("queued before the run starts", () => {
    assert.equal(workflowRunLabel({ status: "queued" }), "queued");
  });

  test("conclusion wins once the run completed", () => {
    assert.equal(
      workflowRunLabel({ status: "completed", conclusion: "success" }),
      "success",
    );
    assert.equal(
      workflowRunLabel({ status: "completed", conclusion: "failure" }),
      "failure",
    );
  });

  test("unknown runs degrade to a question mark", () => {
    assert.equal(workflowRunLabel({}), "?");
  });
});

describe("workflowRunIcon picks the matching icon", () => {
  test("success/failure/running/unknown", () => {
    assert.equal(workflowRunIcon({ status: "completed", conclusion: "success" }), "check");
    assert.equal(workflowRunIcon({ status: "completed", conclusion: "failure" }), "error");
    assert.equal(workflowRunIcon({ status: "in_progress" }), "hourglass_empty");
    assert.equal(workflowRunIcon({ status: "completed", conclusion: "cancelled" }), "close");
    assert.equal(workflowRunIcon({}), "info");
  });
});

describe("listGhWorkflowRuns pins the endpoint", () => {
  test("GETs the actions runs list and unwraps workflow_runs", async () => {
    const runs = await listGhWorkflowRuns("carsaimz/xcoder", 20);
    const call = state.calls.at(-1);
    assert.equal(call.kind, "GET");
    assert.equal(
      call.url,
      "https://api.github.com/repos/carsaimz/xcoder/actions/runs?per_page=20",
    );
    assert.equal(call.token, "tok-actions");
    assert.equal(runs.length, 2);
  });

  test("without a token the list is refused", async () => {
    state.token = "";
    await expect(listGhWorkflowRuns("carsaimz/xcoder")).rejects.toThrow(
      /Sign in/,
    );
    assert.equal(state.calls.length, 0);
  });
});

describe("rerunGhWorkflowRun pins the rerun endpoint", () => {
  test("POSTs to actions/runs/:id/rerun", async () => {
    await rerunGhWorkflowRun("carsaimz/xcoder", 11);
    const call = state.calls.at(-1);
    assert.equal(call.kind, "POST");
    assert.equal(
      call.url,
      "https://api.github.com/repos/carsaimz/xcoder/actions/runs/11/rerun",
    );
    assert.deepEqual(call.body, {});
  });
});

describe("ghActionsFlow guards and navigates", () => {
  test("no token: toast, zero calls", async () => {
    state.token = "";
    await ghActionsFlow();
    assert.equal(state.calls.length, 0);
    assert.ok((state.toasts || []).some((message) => /Sign in/.test(message)));
  });

  test("picks a run and requests a re-run", async () => {
    state.selectQueue = [11, "rerun"];
    await ghActionsFlow();
    const last = state.calls.at(-1);
    assert.equal(last.kind, "POST");
    assert.equal(
      last.url,
      "https://api.github.com/repos/carsaimz/xcoder/actions/runs/11/rerun",
    );
  });

  test("empty repository: toast, no run picker", async () => {
    state.runsPayload = { workflow_runs: [] };
    await ghActionsFlow();
    assert.ok(state.calls.every((call) => call.kind === "GET"));
    assert.ok(
      (state.toasts || []).some((message) => /No workflow runs/.test(message)),
    );
  });
});
