import { describe, expect, it } from "vitest";
import {
  initialWorkspaceState,
  reduceWorkspace,
  type PaneTarget,
} from "../src/state/model.js";

const targets: PaneTarget[] = [
  { paneId: "slot-0-chatgpt", providerId: "chatgpt", selectorVersion: 17 },
  { paneId: "slot-1-claude", providerId: "claude", selectorVersion: 17 },
];

describe("MultiChat transaction reducer", () => {
  it("freezes a non-empty prompt and targets during preparation", () => {
    const state = reduceWorkspace(initialWorkspaceState("draft"), {
      type: "prepare-started",
      token: "txn-1",
      prompt: "hello",
      targets,
    });

    expect(state).toMatchObject({
      phase: "preparing",
      draft: "draft",
      preparedPrompt: "hello",
      token: "txn-1",
      targets,
    });
    expect(Object.values(state.panes).map((pane) => pane.phase)).toEqual([
      "preflighting",
      "preflighting",
    ]);
  });

  it("rejects illegal broadcast transitions", () => {
    expect(() => reduceWorkspace(initialWorkspaceState(), {
      type: "send-confirmed",
      token: "txn-1",
    })).toThrow("illegal-transition");
    expect(() => reduceWorkspace(initialWorkspaceState(), {
      type: "prepare-started",
      token: "txn-1",
      prompt: "   ",
      targets,
    })).toThrow("empty-prompt");
  });

  it("ignores stale operation tokens", () => {
    const preparing = reduceWorkspace(initialWorkspaceState(), {
      type: "prepare-started",
      token: "txn-current",
      prompt: "hello",
      targets,
    });
    expect(reduceWorkspace(preparing, {
      type: "pane-updated",
      token: "txn-stale",
      paneId: targets[0].paneId,
      phase: "filling",
    })).toBe(preparing);
  });

  it("preserves successful panes when retrying failed sends", () => {
    let state = reduceWorkspace(initialWorkspaceState(), {
      type: "prepare-started",
      token: "txn-1",
      prompt: "hello",
      targets,
    });
    for (const target of targets) {
      state = reduceWorkspace(state, {
        type: "pane-updated",
        token: "txn-1",
        paneId: target.paneId,
        phase: "filling",
      });
      state = reduceWorkspace(state, {
        type: "pane-updated",
        token: "txn-1",
        paneId: target.paneId,
        phase: "prepared",
      });
    }
    state = reduceWorkspace(state, { type: "prepare-completed", token: "txn-1" });
    state = reduceWorkspace(state, { type: "send-confirmed", token: "txn-1" });
    state = reduceWorkspace(state, {
      type: "pane-updated",
      token: "txn-1",
      paneId: targets[0].paneId,
      phase: "waiting",
    });
    state = reduceWorkspace(state, {
      type: "pane-updated",
      token: "txn-1",
      paneId: targets[1].paneId,
      phase: "send-failed",
      errorCode: "selector-missing",
    });
    state = reduceWorkspace(state, { type: "send-settled", token: "txn-1" });
    state = reduceWorkspace(state, {
      type: "retry-send",
      token: "txn-1",
      paneIds: [targets[1].paneId],
    });

    expect(state.phase).toBe("sending");
    expect(state.panes[targets[0].paneId].phase).toBe("waiting");
    expect(state.panes[targets[1].paneId].phase).toBe("sending");
  });

  it("continues waiting only after collection failure and cancellation clears content", () => {
    let state = reduceWorkspace(initialWorkspaceState(), {
      type: "prepare-started",
      token: "txn-1",
      prompt: "secret prompt",
      targets: [targets[0]],
    });
    state = reduceWorkspace(state, {
      type: "pane-updated",
      token: "txn-1",
      paneId: targets[0].paneId,
      phase: "filling",
      baseline: "old answer",
    });
    state = reduceWorkspace(state, {
      type: "pane-updated",
      token: "txn-1",
      paneId: targets[0].paneId,
      phase: "prepared",
    });
    state = reduceWorkspace(state, { type: "prepare-completed", token: "txn-1" });
    state = reduceWorkspace(state, { type: "send-confirmed", token: "txn-1" });
    state = reduceWorkspace(state, {
      type: "pane-updated",
      token: "txn-1",
      paneId: targets[0].paneId,
      phase: "waiting",
    });
    state = reduceWorkspace(state, {
      type: "pane-updated",
      token: "txn-1",
      paneId: targets[0].paneId,
      phase: "collection-failed",
    });
    state = reduceWorkspace(state, { type: "send-settled", token: "txn-1" });
    state = reduceWorkspace(state, {
      type: "continue-waiting",
      token: "txn-1",
      paneId: targets[0].paneId,
    });
    expect(state.panes[targets[0].paneId].phase).toBe("waiting");

    state = reduceWorkspace(state, { type: "cancel-started", token: "txn-1" });
    state = reduceWorkspace(state, { type: "cancelled", token: "txn-1" });
    expect(state).toEqual(initialWorkspaceState());
  });
});
