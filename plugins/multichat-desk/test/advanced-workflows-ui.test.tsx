import React from "react";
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
  debateVerdictSource,
  type WorkspaceEngine,
} from "../src/workspace.js";
import {
  initialWorkspaceState,
  type PaneTarget,
  type WorkspaceState,
} from "../src/state/model.js";
import type { BroadcastPrepareOptions } from "../src/automation/transaction.js";
import type { PreferencesV1 } from "../src/state/preferences.js";
import { UploadController } from "../src/workflows/uploads.js";
import {
  TaskAssignmentView,
  type TaskAssignmentViewController,
} from "../src/ui/TaskAssignmentView.js";
import type { TaskAssignmentState } from "../src/workflows/task-assignment.js";
import {
  DebateView,
  type DebateViewController,
} from "../src/ui/DebateView.js";
import {
  initialDebateState,
  type DebateState,
} from "../src/workflows/debate.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

class Sink implements UiSink {
  open() {}
  patch(_patches: UiPatch[]) {}
  close() {}
}

class FakeEngine implements WorkspaceEngine {
  state = initialWorkspaceState("compare products");
  readonly preparations: Array<{
    prompt: string;
    targets: readonly PaneTarget[];
    options?: BroadcastPrepareOptions;
  }> = [];
  private readonly listeners = new Set<(state: WorkspaceState) => void>();

  snapshot() { return this.state; }
  subscribe(listener: (state: WorkspaceState) => void) {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }
  setDraft() {}
  async prepare(
    prompt: string,
    targets: readonly PaneTarget[],
    options?: BroadcastPrepareOptions,
  ) {
    this.preparations.push({ prompt, targets, options });
  }
  async confirmSend() {}
  async retryFailed() {}
  async continueWaiting() {}
  async cancel() {}
  replace(state: WorkspaceState) {
    this.state = state;
    for (const listener of this.listeners) listener(state);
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

function hasNode(root: ReturnType<typeof createAtlasRoot>, id: string): boolean {
  return allNodes(root.snapshot()).some((candidate) => candidate.id === id);
}

const chatgptOnly: PreferencesV1 = {
  schemaVersion: 1,
  slotCount: 1,
  providerIds: ["chatgpt"],
};

const twoProviders: PreferencesV1 = {
  schemaVersion: 1,
  slotCount: 2,
  providerIds: ["chatgpt", "gemini"],
};

class FakeTaskController implements TaskAssignmentViewController {
  state: TaskAssignmentState = {
    phase: "editing",
    goal: "Compare products",
    tasks: [],
    targets: [],
    cursor: 0,
  };
  readonly calls: string[] = [];
  private readonly listeners = new Set<(state: TaskAssignmentState) => void>();

  snapshot() { return this.state; }
  subscribe(listener: (state: TaskAssignmentState) => void) {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }
  setGoal(goal: string) { this.calls.push(`goal:${goal}`); }
  setTask(index: number, value: string) { this.calls.push(`task:${index}:${value}`); }
  async split() { this.calls.push("split"); }
  async prepare() { this.calls.push("prepare"); }
  async confirm() { this.calls.push("confirm"); }
  async retry(paneIds: readonly string[]) { this.calls.push(`retry:${paneIds.join(",")}`); }
  async continueWaiting(paneId: string) { this.calls.push(`continue:${paneId}`); }
  async cancel() { this.calls.push("cancel"); }
  async dispose() { this.calls.push("dispose"); }
  replace(state: TaskAssignmentState) {
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }
}

class FakeDebateController implements DebateViewController {
  state: DebateState = initialDebateState();
  readonly calls: string[] = [];
  private readonly listeners = new Set<(state: DebateState) => void>();
  private targets: readonly PaneTarget[] = [];

  snapshot() { return this.state; }
  targetSnapshot() { return this.targets; }
  subscribe(listener: (state: DebateState) => void) {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }
  async restore() { this.calls.push("restore"); return false; }
  async start(topic: string, rounds: number, targets: readonly PaneTarget[]) {
    this.calls.push(`start:${topic}:${rounds}`);
    this.targets = targets;
  }
  async pause() { this.calls.push("pause"); }
  async resume() { this.calls.push("resume"); }
  async retry() { this.calls.push("retry"); }
  async stop() { this.calls.push("stop"); }
  async reset() { this.calls.push("reset"); }
  async dispose() { this.calls.push("dispose"); }
  replace(state: DebateState) {
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }
}

describe("advanced workflow controls", () => {
  it("renders modes and workflow routes, and passes the selected mode to prepare", () => {
    const engine = new FakeEngine();
    const onTaskAssignment = vi.fn();
    const onDebate = vi.fn();
    const root = createAtlasRoot(new Sink());
    const view = (
      <CoreWorkspace
        engine={engine}
        preferences={chatgptOnly}
        onPreferencesChange={() => {}}
        onTaskAssignment={onTaskAssignment}
        onDebate={onDebate}
      />
    );
    root.render(view);

    expect(node(root, "new-conversation").selected).toBe(true);
    expect(node(root, "mode-deep-research").selected).toBe(false);
    expect(node(root, "mode-image-generation").selected).toBe(false);
    expect(hasNode(root, "attach-file")).toBe(true);
    expect(hasNode(root, "mode-task-assignment")).toBe(true);
    expect(hasNode(root, "mode-debate")).toBe(true);

    root.dispatch({
      kind: "action-invoked",
      id: "mode-deep-research",
      action: "mode-deep-research",
    });
    root.dispatch({
      kind: "action-invoked",
      id: "mode-task-assignment",
      action: "mode-task-assignment",
    });
    root.dispatch({
      kind: "action-invoked",
      id: "mode-debate",
      action: "mode-debate",
    });
    root.dispatch({
      kind: "action-invoked",
      id: "prepare-broadcast",
      action: "prepare-broadcast",
    });

    expect(onTaskAssignment).toHaveBeenCalledOnce();
    expect(onDebate).toHaveBeenCalledOnce();
    expect(engine.preparations[0]?.options).toEqual({
      label: "compare products",
      mode: "deepResearch",
    });

    act(() => engine.replace({ ...engine.state, phase: "preparing" }));
    root.render(view);
    expect(node(root, "mode-deep-research").selected).toBe(true);
    expect(() => root.dispatch({
      kind: "action-invoked",
      id: "mode-image-generation",
      action: "mode-image-generation",
    })).toThrow("No handler");
  });

  it("offers image download only for a collected image result with provider support", () => {
    const engine = new FakeEngine();
    const onDownloadImage = vi.fn(async () => {});
    const root = createAtlasRoot(new Sink());
    const view = (
      <CoreWorkspace
        engine={engine}
        preferences={chatgptOnly}
        onPreferencesChange={() => {}}
        onDownloadImage={onDownloadImage}
      />
    );
    root.render(view);
    expect(hasNode(root, "download-image-slot-0-chatgpt")).toBe(false);
    root.dispatch({
      kind: "action-invoked",
      id: "mode-image-generation",
      action: "mode-image-generation",
    });
    const target: PaneTarget = {
      paneId: "slot-0-chatgpt",
      providerId: "chatgpt",
      selectorVersion: 17,
    };
    act(() => engine.replace({
      phase: "completed",
      draft: "compare products",
      preparedPrompt: "compare products",
      token: "txn-image",
      targets: [target],
      panes: {
        [target.paneId]: {
          ...target,
          phase: "collected",
          answer: "generated image",
        },
      },
    }));
    root.render(view);

    expect(hasNode(root, "download-image-slot-0-chatgpt")).toBe(true);
    root.dispatch({
      kind: "action-invoked",
      id: "download-image-slot-0-chatgpt",
      action: "download-image-slot-0-chatgpt",
    });
    expect(onDownloadImage).toHaveBeenCalledWith(target);
  });

  it("shows per-pane upload failures and retries only that pane", async () => {
    const engine = new FakeEngine();
    let failing = true;
    const uploaded: string[] = [];
    const uploadController = new UploadController({
      files: {
        async pick() {
          return {
            handle: "11111111-1111-4111-8111-111111111111",
            name: "brief.pdf",
            contentType: "application/pdf",
            size: 4_096,
          };
        },
      },
      automation: {
        async run(plan) {
          uploaded.push(plan.nodeId);
          if (failing) {
            throw Object.assign(new Error("failed"), { code: "upload-failed" });
          }
          return { nodeId: plan.nodeId, completedSteps: plan.steps.length };
        },
      },
    });
    const root = createAtlasRoot(new Sink());
    const view = (
      <CoreWorkspace
        engine={engine}
        preferences={chatgptOnly}
        onPreferencesChange={() => {}}
        uploadController={uploadController}
      />
    );
    root.render(view);

    await act(async () => {
      root.dispatch({
        kind: "action-invoked",
        id: "attach-file",
        action: "attach-file",
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    root.render(view);
    expect(node(root, "upload-status-slot-0-chatgpt").value).toBe("File: failed");
    expect(hasNode(root, "retry-upload-slot-0-chatgpt")).toBe(true);

    failing = false;
    await act(async () => {
      root.dispatch({
        kind: "action-invoked",
        id: "retry-upload-slot-0-chatgpt",
        action: "retry-upload-slot-0-chatgpt",
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    root.render(view);
    expect(uploaded).toEqual(["slot-0-chatgpt", "slot-0-chatgpt"]);
    expect(node(root, "upload-status-slot-0-chatgpt").value).toBe("File: uploaded");
  });

  it("renders the task route with one editor per slot and phase-specific controls", () => {
    const controller = new FakeTaskController();
    const engine = new FakeEngine();
    const root = createAtlasRoot(new Sink());
    const view = (
      <TaskAssignmentView
        controller={controller}
        engine={engine}
        preferences={twoProviders}
        onBack={() => controller.calls.push("back")}
      />
    );
    root.render(view);

    expect(node(root, "task-goal").value).toBe("Compare products");
    expect(allNodes(root.snapshot()).filter(({ id }) =>
      id?.startsWith("task-subtask-")
    )).toHaveLength(2);
    expect(hasNode(root, "split-tasks")).toBe(true);

    act(() => controller.replace({
      ...controller.state,
      phase: "splitting",
      errorCode: "ai-poll-failed",
    }));
    root.render(view);
    expect(hasNode(root, "cancel-task-split")).toBe(true);
    expect(node(root, "task-error").value).toBe("ai-poll-failed");

    act(() => controller.replace({
      ...controller.state,
      phase: "reviewing",
      tasks: ["Research A", "Research B"],
    }));
    root.render(view);
    expect(node(root, "task-subtask-0").value).toBe("Research A");
    expect(node(root, "task-subtask-1").value).toBe("Research B");
    expect(hasNode(root, "prepare-task-assignment")).toBe(true);

    act(() => controller.replace({ ...controller.state, phase: "prepared" }));
    root.render(view);
    expect(hasNode(root, "confirm-task-send")).toBe(true);
    expect(hasNode(root, "back-task-workspace")).toBe(false);
  });

  it("renders two-sided debate controls, transcript, recovery, and verdict", () => {
    const controller = new FakeDebateController();
    const onVerdict = vi.fn();
    const root = createAtlasRoot(new Sink());
    const view = (
      <DebateView
        controller={controller}
        initialProviderIds={["chatgpt", "gemini"]}
        onBack={() => controller.calls.push("back")}
        onGenerateVerdict={onVerdict}
      />
    );
    root.render(view);

    expect(allNodes(root.snapshot()).filter(({ kind }) => kind === "web-view"))
      .toHaveLength(2);
    expect(node(root, "debate-rounds").options).toHaveLength(10);
    expect(
      (node(root, "debate-affirmative-provider").options as Array<{ value: string }>)
        .some(({ value }) => value === "gemini"),
    ).toBe(false);
    expect(hasNode(root, "start-debate-run")).toBe(true);
    expect(hasNode(root, "generate-debate-verdict")).toBe(false);

    act(() => controller.replace({
      ...controller.state,
      phase: "running",
      topic: "topic",
      runToken: 1,
    }));
    root.render(view);
    expect(hasNode(root, "pause-debate")).toBe(true);
    expect(hasNode(root, "stop-debate")).toBe(true);

    act(() => controller.replace({
      ...controller.state,
      phase: "paused",
      errorCode: "collection-timeout",
      runToken: 2,
    }));
    root.render(view);
    expect(node(root, "debate-error").value).toBe("collection-timeout");
    expect(hasNode(root, "resume-debate")).toBe(true);
    expect(hasNode(root, "retry-debate")).toBe(true);

    const finished: DebateState = {
      ...controller.state,
      phase: "finished",
      turnPhase: "collected",
      currentRound: 1,
      currentSide: 0,
      turns: [
        {
          round: 0,
          side: 0,
          providerId: "chatgpt",
          speech: "affirmative speech",
          collectedAt: 1,
        },
        {
          round: 0,
          side: 1,
          providerId: "gemini",
          speech: "negative speech",
          collectedAt: 2,
        },
      ],
    };
    act(() => controller.replace(finished));
    root.render(view);
    expect(node(root, "debate-speech-0-0").value).toContain("Affirmative");
    expect(node(root, "debate-speech-0-1").value).toContain("Negative");
    expect(hasNode(root, "reset-debate")).toBe(true);
    expect(hasNode(root, "generate-debate-verdict")).toBe(true);
    root.dispatch({
      kind: "action-invoked",
      id: "generate-debate-verdict",
      action: "generate-debate-verdict",
    });
    expect(onVerdict).toHaveBeenCalledWith(
      finished,
      expect.arrayContaining([
        expect.objectContaining({ providerId: "chatgpt" }),
        expect.objectContaining({ providerId: "gemini" }),
      ]),
    );

    const source = debateVerdictSource(
      finished,
      [
        {
          paneId: "slot-0-chatgpt",
          providerId: "chatgpt",
          selectorVersion: 17,
        },
        {
          paneId: "slot-1-gemini",
          providerId: "gemini",
          selectorVersion: 11,
        },
      ],
      "conversation-1",
      "debate-1",
    );
    expect(source).toEqual(expect.objectContaining({
      sourceConversationId: "conversation-1",
      sourceTurnId: "debate-1",
      question: "topic",
    }));
    expect(source?.sources).toEqual([
      expect.objectContaining({
        providerId: "chatgpt",
        content: "【第 1 轮·正方】\naffirmative speech",
      }),
      expect.objectContaining({
        providerId: "gemini",
        content: "【第 1 轮·反方】\nnegative speech",
      }),
    ]);
  });
});
