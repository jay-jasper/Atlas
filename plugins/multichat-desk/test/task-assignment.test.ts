import { describe, expect, it } from "vitest";
import type {
  AIJobBatch,
  AIJobStart,
  AIStartRequest,
  AIStatus,
} from "@atlas/api";
import {
  TaskAssignmentController,
  parseTaskAssignments,
  type TaskAI,
  type TaskTransactionPort,
} from "../src/workflows/task-assignment.js";
import {
  initialWorkspaceState,
  type PaneTarget,
  type WorkspaceState,
} from "../src/state/model.js";
import type {
  BroadcastPreparationOptions,
} from "../src/workflows/modes.js";
import type { PromptAssignment } from "../src/automation/transaction.js";

const targets: PaneTarget[] = [
  { paneId: "slot-0-chatgpt", providerId: "chatgpt", selectorVersion: 17 },
  { paneId: "slot-1-gemini", providerId: "gemini", selectorVersion: 17 },
];

class FakeAI implements TaskAI {
  configured = true;
  readonly starts: AIStartRequest[] = [];
  readonly cancelled: string[] = [];
  batches: AIJobBatch[] = [];
  nextError?: Error;
  holdNext = false;
  private resolveNext?: (batch: AIJobBatch) => void;

  async status(): Promise<AIStatus> {
    return {
      configured: this.configured,
      reasoningAvailable: false,
      engineKind: this.configured ? "byok" : undefined,
      engineName: this.configured ? "test" : undefined,
    };
  }

  async start(request: AIStartRequest): Promise<AIJobStart> {
    this.starts.push(request);
    return {
      jobId: "job-1",
      cursor: 0,
      engineKind: "byok",
      engineName: "test",
    };
  }

  async next(): Promise<AIJobBatch> {
    if (this.nextError) throw this.nextError;
    if (this.holdNext) {
      return new Promise((resolve) => {
        this.resolveNext = resolve;
      });
    }
    const batch = this.batches.shift();
    if (!batch) throw new Error("batch-missing");
    return batch;
  }

  async cancel(jobId: string): Promise<void> {
    this.cancelled.push(jobId);
    this.resolveNext?.({
      jobId,
      cursor: 0,
      events: [],
      terminal: { state: "cancelled" },
    });
    this.resolveNext = undefined;
  }
}

class FakeTransaction implements TaskTransactionPort {
  state: WorkspaceState = initialWorkspaceState();
  readonly prepared: Array<{
    assignments: readonly PromptAssignment[];
    options: BroadcastPreparationOptions;
  }> = [];
  readonly calls: string[] = [];
  private readonly listeners = new Set<(state: WorkspaceState) => void>();

  snapshot() { return this.state; }
  subscribe(listener: (state: WorkspaceState) => void) {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }
  async prepareAssignments(
    assignments: readonly PromptAssignment[],
    options: BroadcastPreparationOptions,
  ) {
    this.prepared.push({ assignments, options });
    this.state = { ...this.state, phase: "prepared" };
    this.emit();
  }
  async confirmSend() {
    this.calls.push("confirm");
    this.state = { ...this.state, phase: "completed" };
    this.emit();
  }
  async retryFailed(paneIds: readonly string[]) {
    this.calls.push(`retry:${paneIds.join(",")}`);
  }
  async continueWaiting(paneId: string) {
    this.calls.push(`continue:${paneId}`);
  }
  async cancel() {
    this.calls.push("cancel");
    this.state = initialWorkspaceState();
    this.emit();
  }
  private emit() {
    for (const listener of this.listeners) listener(this.state);
  }
}

function completedBatch(content: string): AIJobBatch {
  return {
    jobId: "job-1",
    cursor: 1,
    events: [{ sequence: 1, kind: "content", text: content }],
    terminal: { state: "completed" },
  };
}

describe("task assignment parsing", () => {
  it.each([
    [
      "fenced JSON",
      "```json\n[{\"text\":\"Research A\"},{\"text\":\"Research B\"}]\n```",
    ],
    [
      "leading and trailing prose",
      "Here are tasks:\n[\"Research A\", {\"text\":\"Research B\"}]\nDone.",
    ],
  ])("accepts %s", (_name, raw) => {
    expect(parseTaskAssignments(raw, 2)).toEqual(["Research A", "Research B"]);
  });

  it.each([
    ["invalid-json", "[not json]", "task-json-invalid"],
    ["wrong-count", "[\"one\"]", "task-count-mismatch"],
    ["empty-task", "[\"one\", \"  \"]", "task-empty"],
    [
      "oversized-task",
      JSON.stringify(["one", "x".repeat(32 * 1_024 + 1)]),
      "task-too-large",
    ],
  ])("rejects %s", (_name, raw, code) => {
    expect(() => parseTaskAssignments(raw, 2)).toThrow(code);
  });
});

describe("TaskAssignmentController", () => {
  it("streams a pinned parallel split into an editable review", async () => {
    const ai = new FakeAI();
    ai.batches = [completedBatch('[{"text":"Research A"},{"text":"Research B"}]')];
    const transaction = new FakeTransaction();
    const controller = new TaskAssignmentController({ ai, transaction });

    await controller.split("Compare two products", targets);
    await controller.settled();

    expect(ai.starts[0].systemPrompt).toContain("完全独立、互不依赖");
    expect(ai.starts[0].messages[0].content).toContain("恰好 2 个独立子任务");
    expect(controller.snapshot()).toMatchObject({
      phase: "reviewing",
      goal: "Compare two products",
      tasks: ["Research A", "Research B"],
    });

    controller.setTask(1, "Research B pricing");
    expect(controller.snapshot().tasks[1]).toBe("Research B pricing");
  });

  it("reports unavailable AI and stream failures without inventing tasks", async () => {
    const unavailable = new FakeAI();
    unavailable.configured = false;
    const first = new TaskAssignmentController({
      ai: unavailable,
      transaction: new FakeTransaction(),
    });
    await expect(first.split("goal", targets)).rejects.toThrow("ai-not-configured");
    expect(first.snapshot()).toMatchObject({
      phase: "editing",
      tasks: [],
      errorCode: "ai-not-configured",
    });
    expect(unavailable.starts).toHaveLength(0);

    const failing = new FakeAI();
    failing.nextError = new Error("stream failed");
    const second = new TaskAssignmentController({
      ai: failing,
      transaction: new FakeTransaction(),
    });
    await second.split("goal", targets);
    await second.settled();
    expect(second.snapshot()).toMatchObject({
      phase: "editing",
      tasks: [],
      errorCode: "ai-poll-failed",
    });
  });

  it("cancels active jobs and ignores their incomplete output", async () => {
    const ai = new FakeAI();
    ai.holdNext = true;
    const controller = new TaskAssignmentController({
      ai,
      transaction: new FakeTransaction(),
    });
    await controller.split("goal", targets);
    await Promise.resolve();

    await controller.cancel();
    await controller.settled();

    expect(ai.cancelled).toEqual(["job-1"]);
    expect(controller.snapshot()).toMatchObject({
      phase: "editing",
      tasks: [],
    });
  });

  it("prepares exact per-target prompts and delegates send recovery", async () => {
    const ai = new FakeAI();
    ai.batches = [completedBatch("[\"Research A\", \"Research B\"]")];
    const transaction = new FakeTransaction();
    const controller = new TaskAssignmentController({ ai, transaction });
    await controller.split("Compare products", targets);
    await controller.settled();

    await controller.prepare();

    expect(transaction.prepared).toEqual([{
      assignments: [
        { target: targets[0], prompt: "【任务 1】\nResearch A" },
        { target: targets[1], prompt: "【任务 2】\nResearch B" },
      ],
      options: { label: "Compare products", mode: "normal" },
    }]);
    expect(controller.snapshot().phase).toBe("prepared");

    await controller.confirm();
    await controller.retry(["slot-1-gemini"]);
    await controller.continueWaiting("slot-1-gemini");
    expect(transaction.calls).toEqual([
      "confirm",
      "retry:slot-1-gemini",
      "continue:slot-1-gemini",
    ]);
    expect(controller.snapshot().phase).toBe("completed");
  });
});
