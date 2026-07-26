import {
  ai as liveAI,
  type AIJobBatch,
  type AIStartRequest,
  type AIStatus,
} from "@atlas/api";
import type {
  PromptAssignment,
} from "../automation/transaction.js";
import type {
  PaneTarget,
  WorkspaceState,
} from "../state/model.js";
import type {
  BroadcastMode,
  BroadcastPreparationOptions,
} from "./modes.js";

const MAX_TASK_BYTES = 32 * 1024;
const MAX_GOAL_BYTES = 128 * 1024;
const MAX_OUTPUT_BYTES = 160 * 1024;

export type TaskPhase =
  | "editing"
  | "splitting"
  | "reviewing"
  | "preparing"
  | "prepared"
  | "sending"
  | "collecting"
  | "partial"
  | "completed";

export interface TaskAssignmentState {
  readonly phase: TaskPhase;
  readonly goal: string;
  readonly tasks: readonly string[];
  readonly targets: readonly PaneTarget[];
  readonly aiStatus?: AIStatus;
  readonly activeJobId?: string;
  readonly cursor: number;
  readonly errorCode?: string;
}

export interface TaskAI {
  status: typeof liveAI.status;
  start: typeof liveAI.start;
  next: typeof liveAI.next;
  cancel: typeof liveAI.cancel;
}

export interface TaskTransactionPort {
  snapshot(): WorkspaceState;
  subscribe(listener: (state: WorkspaceState) => void): () => void;
  prepareAssignments(
    assignments: readonly PromptAssignment[],
    options: BroadcastPreparationOptions,
  ): Promise<void>;
  confirmSend(): Promise<void>;
  retryFailed(paneIds: readonly string[]): Promise<void>;
  continueWaiting(paneId: string): Promise<void>;
  cancel(): Promise<void>;
}

export interface TaskAssignmentDependencies {
  readonly ai: TaskAI;
  readonly transaction: TaskTransactionPort;
}

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}

function codeFrom(error: unknown, fallback: string): string {
  if (
    error
    && typeof error === "object"
    && "code" in error
    && typeof error.code === "string"
  ) {
    return error.code;
  }
  if (
    error instanceof Error
    && (error.message.startsWith("task-") || error.message.startsWith("ai-"))
  ) {
    return error.message;
  }
  return fallback;
}

function validateTask(value: string): string {
  const task = value.trim();
  if (!task) throw new Error("task-empty");
  if (utf8Length(task) > MAX_TASK_BYTES) throw new Error("task-too-large");
  return task;
}

export function parseTaskAssignments(raw: string, slotCount: number): string[] {
  if (!Number.isInteger(slotCount) || slotCount < 1 || slotCount > 4) {
    throw new Error("task-count-invalid");
  }
  const first = raw.indexOf("[");
  const last = raw.lastIndexOf("]");
  if (first < 0 || last <= first) throw new Error("task-json-invalid");

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(first, last + 1));
  } catch {
    throw new Error("task-json-invalid");
  }
  if (!Array.isArray(parsed)) throw new Error("task-json-invalid");
  if (parsed.length !== slotCount) throw new Error("task-count-mismatch");
  return parsed.map((item) => {
    if (typeof item === "string") return validateTask(item);
    if (
      item
      && typeof item === "object"
      && "text" in item
      && typeof item.text === "string"
    ) {
      return validateTask(item.text);
    }
    throw new Error("task-json-invalid");
  });
}

export function buildTaskSplitSystemPrompt(slotCount: number): string {
  return `你是一个任务拆解助手。用户会给出一个总目标，你需要把它拆解成可以分别交给不同 AI 平台并行处理的完全独立、互不依赖的子任务。

核心约束：
1. 必须输出恰好 ${slotCount} 个子任务——每个子任务对应一个并行处理窗口，不得多出或少于 ${slotCount} 个。
2. 严禁纵向依赖（串行步骤）：子任务之间绝对不能存在先后顺序。
3. 必须横向拆解（并行视角）：按研究对象、视角维度或模块范围切分。
4. 每个子任务必须自带足够上下文，能脱离原目标独立理解。
5. 只输出 JSON，禁止解释、Markdown 代码块或多余文字。

错误示例：任务 1 写大纲，任务 2 根据任务 1 的大纲写正文。
正确示例：分别研究不同对象、分析不同独立视角，最后由用户合并结果。

输出格式：
[
  { "text": "子任务1的完整描述" },
  { "text": "子任务2的完整描述" }
]`;
}

function splitRequest(goal: string, slotCount: number): AIStartRequest {
  return {
    systemPrompt: buildTaskSplitSystemPrompt(slotCount),
    messages: [{
      role: "user",
      content: `请将以下目标拆解为恰好 ${slotCount} 个独立子任务（对应 ${slotCount} 个并行处理窗口，不可多不可少）：\n\n${goal}`,
    }],
  };
}

function taskPhaseForWorkspace(state: WorkspaceState): TaskPhase | undefined {
  switch (state.phase) {
  case "preparing": return "preparing";
  case "prepared": return "prepared";
  case "sending": return "sending";
  case "collecting": return "collecting";
  case "partial": return "partial";
  case "completed": return "completed";
  default: return undefined;
  }
}

export class TaskAssignmentController {
  private state: TaskAssignmentState = {
    phase: "editing",
    goal: "",
    tasks: [],
    targets: [],
    cursor: 0,
  };
  private readonly listeners = new Set<(state: TaskAssignmentState) => void>();
  private readonly unsubscribeTransaction: () => void;
  private pollTask?: Promise<void>;
  private runToken = 0;
  private rawOutput = "";
  private disposed = false;

  constructor(private readonly dependencies: TaskAssignmentDependencies) {
    this.unsubscribeTransaction = dependencies.transaction.subscribe((state) => {
      const phase = taskPhaseForWorkspace(state);
      if (phase) {
        this.update({ ...this.state, phase });
      } else if (
        state.phase === "editing"
        && [
          "preparing",
          "prepared",
          "sending",
          "collecting",
          "partial",
          "completed",
        ].includes(this.state.phase)
      ) {
        this.update({
          ...this.state,
          phase: this.state.tasks.length > 0 ? "reviewing" : "editing",
        });
      }
    });
  }

  snapshot(): TaskAssignmentState {
    return this.state;
  }

  subscribe(listener: (state: TaskAssignmentState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  setGoal(goal: string): void {
    this.ensureEditable();
    if (utf8Length(goal) > MAX_GOAL_BYTES) throw new Error("task-goal-too-large");
    this.update({ ...this.state, goal, errorCode: undefined });
  }

  setTask(index: number, value: string): void {
    if (this.state.phase !== "reviewing") {
      throw new Error(`task-edit-unavailable:${this.state.phase}`);
    }
    if (!Number.isInteger(index) || index < 0 || index >= this.state.tasks.length) {
      throw new Error(`task-index-invalid:${index}`);
    }
    if (utf8Length(value) > MAX_TASK_BYTES) throw new Error("task-too-large");
    const tasks = [...this.state.tasks];
    tasks[index] = value;
    this.update({ ...this.state, tasks, errorCode: undefined });
  }

  async split(goal: string, targets: readonly PaneTarget[]): Promise<void> {
    this.ensureUsable();
    if (this.state.phase === "splitting" || this.state.activeJobId) {
      throw new Error("task-split-busy");
    }
    const normalizedGoal = goal.trim();
    if (!normalizedGoal) throw new Error("task-goal-empty");
    if (utf8Length(normalizedGoal) > MAX_GOAL_BYTES) {
      throw new Error("task-goal-too-large");
    }
    if (targets.length < 1 || targets.length > 4) {
      throw new Error("invalid-target-count");
    }
    if (new Set(targets.map(({ paneId }) => paneId)).size !== targets.length) {
      throw new Error("duplicate-target");
    }

    const token = ++this.runToken;
    this.rawOutput = "";
    this.update({
      phase: "splitting",
      goal: normalizedGoal,
      tasks: [],
      targets: targets.map((target) => ({ ...target })),
      cursor: 0,
    });
    try {
      const aiStatus = await this.dependencies.ai.status();
      if (token !== this.runToken) return;
      if (!aiStatus.configured) {
        this.update({
          ...this.state,
          phase: "editing",
          aiStatus,
          errorCode: "ai-not-configured",
        });
        throw new Error("ai-not-configured");
      }
      const start = await this.dependencies.ai.start(
        splitRequest(normalizedGoal, targets.length),
      );
      if (token !== this.runToken) {
        await this.dependencies.ai.cancel(start.jobId);
        return;
      }
      this.update({
        ...this.state,
        aiStatus,
        activeJobId: start.jobId,
        cursor: start.cursor,
      });
      this.pollTask = this.poll(token, start.jobId, targets.length);
    } catch (error) {
      if (token === this.runToken) {
        this.update({
          ...this.state,
          phase: "editing",
          activeJobId: undefined,
          errorCode: codeFrom(error, "ai-start-failed"),
        });
      }
      throw error;
    }
  }

  async prepare(mode: BroadcastMode = "normal"): Promise<void> {
    if (this.state.phase !== "reviewing") {
      throw new Error(`task-prepare-unavailable:${this.state.phase}`);
    }
    const tasks = this.state.tasks.map(validateTask);
    if (tasks.length !== this.state.targets.length) {
      throw new Error("task-count-mismatch");
    }
    this.update({ ...this.state, phase: "preparing", errorCode: undefined });
    try {
      await this.dependencies.transaction.prepareAssignments(
        tasks.map((task, index) => ({
          target: this.state.targets[index],
          prompt: `【任务 ${index + 1}】\n${task}`,
        })),
        { label: this.state.goal, mode },
      );
    } catch (error) {
      this.update({
        ...this.state,
        phase: "reviewing",
        errorCode: codeFrom(error, "task-prepare-failed"),
      });
      throw error;
    }
  }

  async confirm(): Promise<void> {
    if (this.state.phase !== "prepared") {
      throw new Error(`task-confirm-unavailable:${this.state.phase}`);
    }
    await this.dependencies.transaction.confirmSend();
  }

  retry(paneIds: readonly string[]): Promise<void> {
    return this.dependencies.transaction.retryFailed(paneIds);
  }

  continueWaiting(paneId: string): Promise<void> {
    return this.dependencies.transaction.continueWaiting(paneId);
  }

  async cancel(): Promise<void> {
    const jobId = this.state.activeJobId;
    if (jobId) {
      this.runToken += 1;
      this.update({
        ...this.state,
        phase: "editing",
        tasks: [],
        activeJobId: undefined,
        cursor: 0,
        errorCode: undefined,
      });
      try {
        await this.dependencies.ai.cancel(jobId);
      } finally {
        await this.settled();
      }
      return;
    }
    if (this.dependencies.transaction.snapshot().phase !== "editing") {
      await this.dependencies.transaction.cancel();
    }
  }

  async settled(): Promise<void> {
    await this.pollTask;
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    await this.cancel();
    this.unsubscribeTransaction();
    this.listeners.clear();
    this.disposed = true;
  }

  private async poll(
    token: number,
    jobId: string,
    slotCount: number,
  ): Promise<void> {
    try {
      while (
        token === this.runToken
        && this.state.activeJobId === jobId
      ) {
        const batch = await this.dependencies.ai.next(jobId, this.state.cursor);
        if (token !== this.runToken || this.state.activeJobId !== jobId) return;
        if (batch.jobId !== jobId) {
          await this.dependencies.ai.cancel(jobId);
          this.finishSplit("ai-job-mismatch");
          return;
        }
        this.applyBatch(batch);
        if (utf8Length(this.rawOutput) > MAX_OUTPUT_BYTES) {
          await this.dependencies.ai.cancel(jobId);
          this.finishSplit("task-output-too-large");
          return;
        }
        if (batch.terminal) {
          if (batch.terminal.state === "completed") {
            try {
              const tasks = parseTaskAssignments(this.rawOutput, slotCount);
              this.update({
                ...this.state,
                phase: "reviewing",
                tasks,
                activeJobId: undefined,
                errorCode: undefined,
              });
            } catch (error) {
              this.finishSplit(codeFrom(error, "task-json-invalid"));
            }
          } else if (batch.terminal.state === "cancelled") {
            this.finishSplit(undefined);
          } else {
            this.finishSplit(batch.terminal.errorCode ?? "ai-job-failed");
          }
          return;
        }
      }
    } catch (error) {
      if (token === this.runToken && this.state.activeJobId === jobId) {
        this.finishSplit(codeFrom(error, "ai-poll-failed"));
      }
    }
  }

  private applyBatch(batch: AIJobBatch): void {
    let cursor = this.state.cursor;
    for (const event of batch.events) {
      if (event.sequence <= cursor) continue;
      if (event.kind === "content") this.rawOutput += event.text;
      cursor = event.sequence;
    }
    this.update({
      ...this.state,
      cursor: Math.max(cursor, batch.cursor),
    });
  }

  private finishSplit(errorCode: string | undefined): void {
    this.update({
      ...this.state,
      phase: "editing",
      tasks: [],
      activeJobId: undefined,
      errorCode,
    });
  }

  private ensureEditable(): void {
    if (this.state.phase !== "editing" && this.state.phase !== "reviewing") {
      throw new Error(`task-edit-unavailable:${this.state.phase}`);
    }
  }

  private ensureUsable(): void {
    if (this.disposed) throw new Error("task-controller-disposed");
  }

  private update(state: TaskAssignmentState): void {
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }
}
