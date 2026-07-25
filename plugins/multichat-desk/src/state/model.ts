import type { ProviderId } from "../providers/schema.js";

export type PanePhase =
  | "idle"
  | "preflighting"
  | "filling"
  | "prepared"
  | "sending"
  | "waiting"
  | "generating"
  | "stable"
  | "collected"
  | "fill-failed"
  | "send-failed"
  | "collection-failed"
  | "unavailable";

export type BroadcastPhase =
  | "editing"
  | "preparing"
  | "prepared"
  | "sending"
  | "collecting"
  | "partial"
  | "completed"
  | "cancelling";

export interface PaneTarget {
  readonly paneId: string;
  readonly providerId: ProviderId;
  readonly selectorVersion: number;
}

export interface PaneState extends PaneTarget {
  readonly phase: PanePhase;
  readonly baseline?: string;
  readonly answer?: string;
  readonly errorCode?: string;
}

export interface WorkspaceState {
  readonly phase: BroadcastPhase;
  readonly draft: string;
  readonly preparedPrompt?: string;
  readonly token?: string;
  readonly targets: readonly PaneTarget[];
  readonly panes: Readonly<Record<string, PaneState>>;
}

export type WorkspaceAction =
  | { type: "draft-changed"; draft: string }
  | {
    type: "prepare-started";
    token: string;
    prompt: string;
    targets: readonly PaneTarget[];
  }
  | {
    type: "pane-updated";
    token: string;
    paneId: string;
    phase: PanePhase;
    baseline?: string;
    answer?: string;
    errorCode?: string;
  }
  | { type: "prepare-completed"; token: string }
  | { type: "prepare-failed"; token: string }
  | { type: "send-confirmed"; token: string }
  | { type: "send-settled"; token: string }
  | { type: "collection-settled"; token: string }
  | { type: "retry-send"; token: string; paneIds: readonly string[] }
  | { type: "continue-waiting"; token: string; paneId: string }
  | { type: "cancel-started"; token: string }
  | { type: "cancelled"; token: string };

const paneTransitions: Readonly<Record<PanePhase, readonly PanePhase[]>> = {
  idle: ["preflighting"],
  preflighting: ["filling", "fill-failed", "unavailable"],
  filling: ["prepared", "fill-failed"],
  prepared: ["sending", "idle"],
  sending: ["waiting", "send-failed"],
  waiting: ["generating", "collection-failed"],
  generating: ["stable", "collection-failed"],
  stable: ["collected", "collection-failed"],
  collected: [],
  "fill-failed": ["preflighting", "idle"],
  "send-failed": ["sending"],
  "collection-failed": ["waiting"],
  unavailable: ["preflighting", "idle"],
};

export function initialWorkspaceState(draft = ""): WorkspaceState {
  return {
    phase: "editing",
    draft,
    targets: [],
    panes: {},
  };
}

function activeToken(state: WorkspaceState, token: string): boolean {
  return state.token === token;
}

function assertPhase(
  state: WorkspaceState,
  phases: readonly BroadcastPhase[],
): void {
  if (!phases.includes(state.phase)) {
    throw new Error(`illegal-transition:${state.phase}`);
  }
}

function updatePane(
  state: WorkspaceState,
  action: Extract<WorkspaceAction, { type: "pane-updated" }>,
): WorkspaceState {
  const current = state.panes[action.paneId];
  if (!current) throw new Error(`pane-missing:${action.paneId}`);
  if (
    current.phase !== action.phase
    && !paneTransitions[current.phase].includes(action.phase)
  ) {
    throw new Error(`illegal-pane-transition:${current.phase}:${action.phase}`);
  }
  return {
    ...state,
    panes: {
      ...state.panes,
      [action.paneId]: {
        ...current,
        phase: action.phase,
        baseline: action.baseline ?? current.baseline,
        answer: action.answer ?? current.answer,
        errorCode: action.errorCode,
      },
    },
  };
}

export function reduceWorkspace(
  state: WorkspaceState,
  action: WorkspaceAction,
): WorkspaceState {
  if (action.type === "draft-changed") {
    assertPhase(state, ["editing"]);
    return { ...state, draft: action.draft };
  }
  if (action.type !== "prepare-started") {
    if (!state.token) throw new Error(`illegal-transition:${state.phase}`);
    if (!activeToken(state, action.token)) return state;
  }

  switch (action.type) {
  case "prepare-started": {
    assertPhase(state, ["editing"]);
    if (!action.prompt.trim()) throw new Error("empty-prompt");
    if (action.targets.length < 1 || action.targets.length > 4) {
      throw new Error("invalid-target-count");
    }
    const providers = new Set(action.targets.map((target) => target.providerId));
    const panes = new Set(action.targets.map((target) => target.paneId));
    if (providers.size !== action.targets.length || panes.size !== action.targets.length) {
      throw new Error("duplicate-target");
    }
    return {
      phase: "preparing",
      draft: state.draft,
      preparedPrompt: action.prompt,
      token: action.token,
      targets: action.targets.map((target) => ({ ...target })),
      panes: Object.fromEntries(action.targets.map((target) => [
        target.paneId,
        { ...target, phase: "preflighting" as const },
      ])),
    };
  }
  case "pane-updated":
    return updatePane(state, action);
  case "prepare-completed":
    assertPhase(state, ["preparing"]);
    if (Object.values(state.panes).some((pane) => pane.phase !== "prepared")) {
      throw new Error("prepare-incomplete");
    }
    return { ...state, phase: "prepared" };
  case "prepare-failed":
    assertPhase(state, ["preparing"]);
    return {
      phase: "editing",
      draft: state.draft,
      targets: state.targets,
      panes: state.panes,
    };
  case "send-confirmed":
    assertPhase(state, ["prepared"]);
    return {
      ...state,
      phase: "sending",
      panes: Object.fromEntries(Object.entries(state.panes).map(([id, pane]) => [
        id,
        { ...pane, phase: "sending" as const, errorCode: undefined },
      ])),
    };
  case "send-settled": {
    assertPhase(state, ["sending"]);
    const panes = Object.values(state.panes);
    const failed = panes.some(
      (pane) => pane.phase === "send-failed" || pane.phase === "collection-failed",
    );
    const allCollected = panes.every((pane) => pane.phase === "collected");
    return {
      ...state,
      phase: allCollected ? "completed" : failed ? "partial" : "collecting",
    };
  }
  case "collection-settled": {
    assertPhase(state, ["collecting", "partial"]);
    const panes = Object.values(state.panes);
    const failed = panes.some(
      (pane) => pane.phase === "send-failed" || pane.phase === "collection-failed",
    );
    const allCollected = panes.every((pane) => pane.phase === "collected");
    return {
      ...state,
      phase: allCollected ? "completed" : failed ? "partial" : "collecting",
    };
  }
  case "retry-send": {
    assertPhase(state, ["partial"]);
    const paneIds = new Set(action.paneIds);
    if (
      paneIds.size < 1
      || [...paneIds].some((id) => state.panes[id]?.phase !== "send-failed")
    ) {
      throw new Error("invalid-retry-target");
    }
    return {
      ...state,
      phase: "sending",
      panes: Object.fromEntries(Object.entries(state.panes).map(([id, pane]) => [
        id,
        paneIds.has(id)
          ? { ...pane, phase: "sending" as const, errorCode: undefined }
          : pane,
      ])),
    };
  }
  case "continue-waiting": {
    assertPhase(state, ["partial", "collecting"]);
    const pane = state.panes[action.paneId];
    if (pane?.phase !== "collection-failed") {
      throw new Error("invalid-wait-target");
    }
    return {
      ...state,
      phase: "collecting",
      panes: {
        ...state.panes,
        [action.paneId]: {
          ...pane,
          phase: "waiting",
          errorCode: undefined,
        },
      },
    };
  }
  case "cancel-started":
    assertPhase(state, [
      "preparing",
      "prepared",
      "sending",
      "collecting",
      "partial",
      "completed",
    ]);
    return { ...state, phase: "cancelling" };
  case "cancelled":
    assertPhase(state, ["cancelling"]);
    return initialWorkspaceState();
  }
}
