import React, { useState } from "react";
import { act } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import {
  createAtlasRoot,
  type UiNode,
  type UiPatch,
  type UiSink,
} from "@atlas/react-renderer";
import {
  CoreWorkspace,
  default as Workspace,
  type WorkspaceEngine,
} from "../src/workspace.js";
import {
  initialWorkspaceState,
  type PaneTarget,
  type WorkspaceState,
} from "../src/state/model.js";
import {
  DEFAULT_PREFERENCES,
  type PreferencesV1,
} from "../src/state/preferences.js";
import { createNavigation } from "../src/state/navigation.js";
import type { WorkspaceHistoryState } from "../src/history/repository.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

class Sink implements UiSink {
  opened?: UiNode;
  patches: UiPatch[] = [];
  open(node: UiNode) { this.opened = node; }
  patch(patches: UiPatch[]) { this.patches.push(...patches); }
  close() {}
}

class FakeEngine implements WorkspaceEngine {
  state = initialWorkspaceState();
  readonly calls: Array<{ method: string; value?: unknown }> = [];
  private readonly listeners = new Set<(state: WorkspaceState) => void>();

  snapshot() { return this.state; }
  subscribe(listener: (state: WorkspaceState) => void) {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }
  setDraft(draft: string) {
    this.calls.push({ method: "setDraft", value: draft });
    this.state = { ...this.state, draft };
    this.emit();
  }
  async prepare(prompt: string, targets: readonly PaneTarget[]) {
    this.calls.push({ method: "prepare", value: { prompt, targets } });
  }
  async confirmSend() { this.calls.push({ method: "confirmSend" }); }
  async retryFailed(paneIds: readonly string[]) {
    this.calls.push({ method: "retryFailed", value: paneIds });
  }
  async continueWaiting(paneId: string) {
    this.calls.push({ method: "continueWaiting", value: paneId });
  }
  async cancel() { this.calls.push({ method: "cancel" }); }
  dispose() { this.calls.push({ method: "dispose" }); }

  replace(state: WorkspaceState) {
    this.state = state;
    this.emit();
  }

  private emit() {
    for (const listener of this.listeners) listener(this.state);
  }
}

function allNodes(node: UiNode | undefined): UiNode[] {
  if (!node) return [];
  return [node, ...(node.children ?? []).flatMap(allNodes)];
}

function node(root: ReturnType<typeof createAtlasRoot>, id: string): UiNode {
  const found = allNodes(root.snapshot()).find((candidate) => candidate.id === id);
  if (!found) throw new Error(`node-missing:${id}`);
  return found;
}

function webViews(root: ReturnType<typeof createAtlasRoot>): UiNode[] {
  return allNodes(root.snapshot()).filter((candidate) => candidate.kind === "web-view");
}

function Harness({
  engine,
  initial = DEFAULT_PREFERENCES,
  onOpenSummary,
}: {
  engine: WorkspaceEngine;
  initial?: PreferencesV1;
  onOpenSummary?: (state: WorkspaceState) => void;
}) {
  const [preferences, setPreferences] = useState(initial);
  return (
    <CoreWorkspace
      engine={engine}
      preferences={preferences}
      onPreferencesChange={setPreferences}
      onOpenSummary={onOpenSummary}
    />
  );
}

describe("Core MultiChat workspace", () => {
  it("renders the first-run providers, stable pane identities, and all layouts", () => {
    const sink = new Sink();
    const root = createAtlasRoot(sink);
    root.render(<Harness engine={new FakeEngine()} />);

    expect(webViews(root).map(({ id }) => id)).toEqual([
      "slot-0-chatgpt",
      "slot-1-gemini",
      "slot-2-grok",
    ]);
    expect(webViews(root).map(({ profile }) => profile)).toEqual([
      "multichat-chatgpt",
      "multichat-gemini",
      "multichat-grok",
    ]);
    expect(node(root, "layout-count").options).toEqual([
      { value: "1", title: "1 Pane" },
      { value: "2", title: "2 Panes" },
      { value: "3", title: "3 Panes" },
      { value: "4", title: "4 Panes" },
    ]);
    const firstOptions = node(root, "provider-slot-0").options as Array<{ value: string }>;
    expect(firstOptions.some(({ value }) => value === "chatgpt")).toBe(true);
    expect(firstOptions.some(({ value }) => value === "gemini")).toBe(false);
    expect(firstOptions.some(({ value }) => value === "grok")).toBe(false);
  });

  it("preserves WebView IDs for status updates and replaces only the changed slot", () => {
    const engine = new FakeEngine();
    const sink = new Sink();
    const root = createAtlasRoot(sink);
    const view = <Harness engine={engine} />;
    root.render(view);
    const initialIds = webViews(root).map(({ id }) => id);

    act(() => engine.replace({ ...engine.state, phase: "preparing" }));
    root.render(view);
    expect(webViews(root).map(({ id }) => id)).toEqual(initialIds);

    act(() => engine.replace({ ...engine.state, phase: "editing" }));
    root.render(view);
    root.dispatch({
      kind: "dropdown-changed",
      id: "provider-slot-1",
      value: "claude",
    });
    expect(webViews(root).map(({ id }) => id)).toEqual([
      "slot-0-chatgpt",
      "slot-1-claude",
      "slot-2-grok",
    ]);
  });

  it("routes prepare, confirm, cancel, retry, and continue-waiting exactly", () => {
    const engine = new FakeEngine();
    const sink = new Sink();
    const root = createAtlasRoot(sink);
    const view = <Harness engine={engine} />;
    root.render(view);
    root.dispatch({ kind: "text-changed", id: "broadcast-prompt", value: "hello" });
    root.dispatch({ kind: "action-invoked", id: "prepare-broadcast", action: "prepare-broadcast" });
    expect(engine.calls.at(-1)).toMatchObject({
      method: "prepare",
      value: {
        prompt: "hello",
        targets: [
          { paneId: "slot-0-chatgpt", providerId: "chatgpt", selectorVersion: 17 },
          { paneId: "slot-1-gemini", providerId: "gemini", selectorVersion: 17 },
          { paneId: "slot-2-grok", providerId: "grok", selectorVersion: 17 },
        ],
      },
    });

    act(() => engine.replace({ ...engine.state, phase: "prepared" }));
    root.render(view);
    root.dispatch({ kind: "action-invoked", id: "confirm-send", action: "confirm-send" });
    expect(engine.calls.at(-1)?.method).toBe("confirmSend");
    root.dispatch({ kind: "action-invoked", id: "cancel-broadcast", action: "cancel-broadcast" });
    expect(engine.calls.at(-1)?.method).toBe("cancel");

    const failedTarget: PaneTarget = {
      paneId: "slot-0-chatgpt",
      providerId: "chatgpt",
      selectorVersion: 17,
    };
    act(() => engine.replace({
      ...engine.state,
      phase: "partial",
      token: "txn-1",
      targets: [failedTarget],
      panes: {
        [failedTarget.paneId]: { ...failedTarget, phase: "send-failed" },
      },
    }));
    root.render(view);
    root.dispatch({
      kind: "action-invoked",
      id: "retry-slot-0-chatgpt",
      action: "retry-slot-0-chatgpt",
    });
    expect(engine.calls.at(-1)).toEqual({
      method: "retryFailed",
      value: ["slot-0-chatgpt"],
    });

    act(() => engine.replace({
      ...engine.state,
      panes: {
        [failedTarget.paneId]: { ...failedTarget, phase: "collection-failed" },
      },
    }));
    root.render(view);
    root.dispatch({
      kind: "action-invoked",
      id: "continue-slot-0-chatgpt",
      action: "continue-slot-0-chatgpt",
    });
    expect(engine.calls.at(-1)).toEqual({
      method: "continueWaiting",
      value: "slot-0-chatgpt",
    });
  });

  it("locks prompt, provider, and layout changes in active phases", () => {
    for (const phase of ["prepared", "sending", "collecting"] as const) {
      const engine = new FakeEngine();
      engine.state = { ...engine.state, phase, token: "txn-1" };
      const root = createAtlasRoot(new Sink());
      root.render(<Harness engine={engine} />);

      expect(() => root.dispatch({
        kind: "text-changed",
        id: "broadcast-prompt",
        value: "changed",
      })).toThrow("No handler");
      expect(node(root, "layout-count").options).toEqual([
        { value: "3", title: "3 Panes" },
      ]);
      expect(node(root, "provider-slot-0").options).toEqual([
        { value: "chatgpt", title: "ChatGPT" },
      ]);
      root.unmount();
    }
  });

  it("loads, persists, and cleans up the command lifecycle", async () => {
    const engine = new FakeEngine();
    const storage = {
      getItem: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        slotCount: 2,
        providerIds: ["claude", "qwen"],
      }),
      setItem: vi.fn().mockResolvedValue(undefined),
    };
    const dependencies = {
      storage,
      createEngine: () => engine,
    };
    const view = <Workspace dependencies={dependencies} />;
    const root = createAtlasRoot(new Sink());
    root.render(view);

    await act(async () => {
      await Promise.resolve();
    });
    root.render(view);
    expect(webViews(root).map(({ id }) => id)).toEqual([
      "slot-0-claude",
      "slot-1-qwen",
    ]);

    root.dispatch({
      kind: "dropdown-changed",
      id: "provider-slot-1",
      value: "gemini",
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(storage.setItem).toHaveBeenCalledWith(
      "multichat.preferences.v1",
      {
        schemaVersion: 1,
        slotCount: 2,
        providerIds: ["claude", "gemini"],
      },
    );

    root.unmount();
    expect(engine.calls.at(-1)?.method).toBe("dispose");
  });

  it("exposes summary only after at least one answer is collected", () => {
    const engine = new FakeEngine();
    const root = createAtlasRoot(new Sink());
    const onOpenSummary = vi.fn();
    root.render(<Harness engine={engine} onOpenSummary={onOpenSummary} />);

    expect(allNodes(root.snapshot()).find(({ id }) => id === "open-summary"))
      .toBeUndefined();
    act(() => engine.replace(completedWorkspaceState("txn-summary")));
    root.render(<Harness engine={engine} onOpenSummary={onOpenSummary} />);
    expect(node(root, "open-summary")).toBeDefined();
    root.dispatch({
      kind: "action-invoked",
      id: "open-summary",
      action: "open-summary",
    });
    expect(onOpenSummary).toHaveBeenCalledWith(engine.state);
  });

  it("opens summary without starting Atlas AI", () => {
    const engine = new FakeEngine();
    engine.state = completedWorkspaceState("txn-route");
    const navigation = createNavigation();
    const aiStart = vi.fn();
    const root = createAtlasRoot(new Sink());
    root.render(<Workspace dependencies={{
      createEngine: () => engine,
      navigation,
      ai: {
        status: vi.fn().mockResolvedValue({
          configured: true,
          reasoningAvailable: false,
        }),
        start: aiStart,
        next: vi.fn(),
        cancel: vi.fn(),
      },
    }} />);

    root.dispatch({
      kind: "action-invoked",
      id: "open-summary",
      action: "open-summary",
    });

    expect(navigation.snapshot().kind).toBe("summary");
    expect(aiStart).not.toHaveBeenCalled();
  });

  it("persists every partial and completed emission with one transaction identity", async () => {
    const engine = new FakeEngine();
    const calls: WorkspaceHistoryState[] = [];
    const history = {
      recordWorkspaceState: vi.fn(async (state: WorkspaceHistoryState) => {
        calls.push(state);
      }),
    };
    const root = createAtlasRoot(new Sink());
    root.render(<Workspace dependencies={{
      createEngine: () => engine,
      history,
    }} />);

    act(() => engine.replace(partialWorkspaceState("txn-1")));
    act(() => engine.replace(completedWorkspaceState("txn-1")));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(history.recordWorkspaceState).toHaveBeenCalledTimes(2);
    expect(calls.map(({ token }) => token)).toEqual(["txn-1", "txn-1"]);
  });
});

function partialWorkspaceState(token: string): WorkspaceState {
  const collected: PaneTarget = {
    paneId: "slot-0-chatgpt",
    providerId: "chatgpt",
    selectorVersion: 17,
  };
  const failed: PaneTarget = {
    paneId: "slot-1-claude",
    providerId: "claude",
    selectorVersion: 17,
  };
  return {
    phase: "partial",
    draft: "question",
    preparedPrompt: "question",
    token,
    targets: [collected, failed],
    panes: {
      [collected.paneId]: { ...collected, phase: "collected", answer: "answer" },
      [failed.paneId]: {
        ...failed,
        phase: "collection-failed",
        errorCode: "collection-timeout",
      },
    },
  };
}

function completedWorkspaceState(token: string): WorkspaceState {
  const state = partialWorkspaceState(token);
  const failed = state.targets[1];
  return {
    ...state,
    phase: "completed",
    panes: {
      ...state.panes,
      [failed.paneId]: { ...failed, phase: "collected", answer: "answer-b" },
    },
  };
}
