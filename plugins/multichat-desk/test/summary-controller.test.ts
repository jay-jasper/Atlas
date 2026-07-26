import { describe, expect, it } from "vitest";
import type {
  AIJobBatch,
  AIJobStart,
  AIStartRequest,
  AIStatus,
} from "@atlas/api";
import {
  SummaryController,
  type SummaryGenerateInput,
} from "../src/summaries/controller.js";
import type { SummarySession } from "../src/summaries/models.js";
import { SUMMARY_ROLES } from "../src/summaries/roles.js";

describe("summary controller", () => {
  it("streams content and reasoning into separate fields", async () => {
    const fixture = summaryControllerFixture([
      batch(2, [
        { sequence: 1, kind: "reasoning", text: "check" },
        { sequence: 2, kind: "content", text: "answer" },
      ]),
      terminalBatch(2, "completed"),
    ]);

    await fixture.controller.generate(fixture.input);
    await fixture.controller.settled();

    const version = latestVersion(fixture.controller.snapshot().session!);
    expect(version.reasoning).toBe("check");
    expect(version.content).toBe("answer");
    expect(version.status).toBe("completed");
  });

  it("regeneration retains the prior completed version", async () => {
    const fixture = summaryControllerFixture([
      contentBatch("first"),
      terminalBatch(1, "completed"),
    ]);
    await fixture.controller.generate(fixture.input);
    await fixture.controller.settled();
    fixture.ai.enqueue([
      contentBatch("second"),
      terminalBatch(1, "completed"),
    ]);

    await fixture.controller.regenerate();
    await fixture.controller.settled();

    const versions = latestAssistant(fixture.controller.snapshot().session!).versions!;
    expect(versions.map(({ content }) => content)).toEqual(["first", "second"]);
    expect(versions.at(-1)!.status).toBe("completed");
  });

  it("cancel keeps a labelled partial and leaves prior complete current", async () => {
    const fixture = summaryControllerFixture([
      contentBatch("first"),
      terminalBatch(1, "completed"),
    ]);
    await fixture.controller.generate(fixture.input);
    await fixture.controller.settled();
    fixture.ai.enqueue([contentBatch("partial")]);
    await fixture.controller.regenerate();
    await waitFor(() => latestVersion(fixture.controller.snapshot().session!).content === "partial");
    const assistant = latestAssistant(fixture.controller.snapshot().session!);
    const priorVersionId = assistant.currentVersionId;

    await fixture.controller.cancel();

    expect(assistant.versions!.at(-1)!.status).toBe("cancelled");
    expect(assistant.currentVersionId).toBe(priorVersionId);
    expect(fixture.ai.cancelled).toEqual(["job-2"]);
  });

  it("ignores replayed sequences and continues after empty batches", async () => {
    const fixture = summaryControllerFixture([
      batch(1, [{ sequence: 1, kind: "content", text: "one" }]),
      batch(1, [{ sequence: 1, kind: "content", text: "one" }]),
      batch(1, []),
      batch(2, [{ sequence: 2, kind: "content", text: "two" }]),
      terminalBatch(2, "completed"),
    ]);

    await fixture.controller.generate(fixture.input);
    await fixture.controller.settled();

    expect(latestVersion(fixture.controller.snapshot().session!).content).toBe("onetwo");
    expect(fixture.ai.nextCalls).toBe(5);
  });

  it("stores failed terminal state and retry does not duplicate the user", async () => {
    const fixture = summaryControllerFixture([
      contentBatch("partial"),
      {
        jobId: "job-1",
        cursor: 1,
        events: [],
        terminal: {
          state: "failed",
          errorCode: "provider-failed",
          message: "safe",
        },
      },
    ]);
    await fixture.controller.generate(fixture.input);
    await fixture.controller.settled();
    expect(latestVersion(fixture.controller.snapshot().session!).status).toBe("failed");
    fixture.ai.enqueue([
      contentBatch("recovered"),
      terminalBatch(1, "completed"),
    ]);

    await fixture.controller.retry();
    await fixture.controller.settled();

    const session = fixture.controller.snapshot().session!;
    expect(session.messages.filter(({ role }) => role === "user")).toHaveLength(1);
    expect(latestAssistant(session).versions).toHaveLength(2);
    expect(latestVersion(session).content).toBe("recovered");
  });

  it("supports context-round bounds and explicit version selection", async () => {
    const fixture = summaryControllerFixture([
      contentBatch("first"),
      terminalBatch(1, "completed"),
    ]);
    await fixture.controller.generate(fixture.input);
    await fixture.controller.settled();
    fixture.ai.enqueue([
      contentBatch("second"),
      terminalBatch(1, "completed"),
    ]);
    await fixture.controller.regenerate();
    await fixture.controller.settled();
    const assistant = latestAssistant(fixture.controller.snapshot().session!);
    const first = assistant.versions![0].id;

    await fixture.controller.selectVersion(assistant.id, first);
    for (const value of [0, 5, 20]) {
      await expect(fixture.controller.setContextRounds(value)).resolves.toBeUndefined();
      expect(fixture.controller.snapshot().session!.contextRounds).toBe(value);
    }
    await expect(fixture.controller.setContextRounds(21)).rejects.toThrow(
      "summary-context-rounds",
    );
    expect(assistant.currentVersionId).toBe(first);
  });

  it("checkpoints by byte/time cadence and on terminal paths", async () => {
    let now = 0;
    const fixture = summaryControllerFixture([
      contentBatch("x".repeat(16 * 1_024)),
      () => {
        now = 2_001;
        return batch(2, [{ sequence: 2, kind: "reasoning", text: "later" }]);
      },
      terminalBatch(2, "completed"),
    ], { now: () => now });

    await fixture.controller.generate(fixture.input);
    await fixture.controller.settled();

    expect(fixture.history.saved.length).toBeGreaterThanOrEqual(4);
    expect(latestVersion(fixture.history.saved.at(-1)!).status).toBe("completed");
  });

  it("dispose cancels the host job and checkpoints the partial version", async () => {
    const fixture = summaryControllerFixture([contentBatch("partial")]);
    await fixture.controller.generate(fixture.input);
    await waitFor(() => latestVersion(fixture.controller.snapshot().session!).content === "partial");

    await fixture.controller.dispose();

    expect(fixture.ai.cancelled).toEqual(["job-1"]);
    expect(latestVersion(fixture.history.saved.at(-1)!).status).toBe("cancelled");
  });
});

type BatchSource = AIJobBatch | (() => AIJobBatch);

function summaryControllerFixture(
  batches: BatchSource[],
  overrides: { now?: () => number } = {},
) {
  let id = 0;
  const ai = new FakeSummaryAI(batches);
  const history = new FakeSummaryHistory();
  const controller = new SummaryController({
    ai,
    history,
    now: overrides.now ?? (() => ++id),
    createId: () => `generated-${++id}`,
  });
  const input: SummaryGenerateInput = {
    sourceConversationId: "conversation-1",
    sourceTurnId: "turn-1",
    title: "Summary",
    role: SUMMARY_ROLES[0],
    question: "question",
    sources: [{
      providerId: "chatgpt",
      providerName: "ChatGPT",
      content: "source answer",
    }],
    requirement: "",
    contextRounds: 5,
  };
  return { ai, history, controller, input };
}

class FakeSummaryAI {
  readonly cancelled: string[] = [];
  readonly starts: AIStartRequest[] = [];
  nextCalls = 0;
  private jobs: BatchSource[][] = [];
  private active: BatchSource[] = [];
  private waiters: Array<(batch: AIJobBatch) => void> = [];

  constructor(initial: BatchSource[]) {
    this.jobs.push(initial);
  }

  enqueue(batches: BatchSource[]): void {
    this.jobs.push(batches);
  }

  async status(): Promise<AIStatus> {
    return {
      configured: true,
      engineKind: "byok",
      engineName: "OpenAI",
      reasoningAvailable: true,
    };
  }

  async start(request: AIStartRequest): Promise<AIJobStart> {
    this.starts.push(structuredClone(request));
    this.active = this.jobs.shift() ?? [];
    return {
      jobId: `job-${this.starts.length}`,
      cursor: 0,
      engineKind: "byok",
      engineName: "OpenAI",
    };
  }

  async next(jobId: string): Promise<AIJobBatch> {
    this.nextCalls += 1;
    const source = this.active.shift();
    if (source) return withJob(typeof source === "function" ? source() : source, jobId);
    return new Promise((resolve) => this.waiters.push(
      (batchValue) => resolve(withJob(batchValue, jobId)),
    ));
  }

  async cancel(jobId: string): Promise<void> {
    this.cancelled.push(jobId);
    const resolve = this.waiters.shift();
    resolve?.({
      jobId,
      cursor: 0,
      events: [],
      terminal: { state: "cancelled" },
    });
  }
}

class FakeSummaryHistory {
  readonly saved: SummarySession[] = [];

  async saveSummary(session: SummarySession): Promise<void> {
    this.saved.push(structuredClone(session));
  }
}

function batch(
  cursor: number,
  events: AIJobBatch["events"],
): AIJobBatch {
  return { jobId: "job-1", cursor, events };
}

function contentBatch(text: string): AIJobBatch {
  return batch(1, [{ sequence: 1, kind: "content", text }]);
}

function terminalBatch(
  cursor: number,
  state: "completed" | "cancelled",
): AIJobBatch {
  return {
    jobId: "job-1",
    cursor,
    events: [],
    terminal: { state },
  };
}

function withJob(value: AIJobBatch, jobId: string): AIJobBatch {
  return { ...value, jobId };
}

function latestAssistant(session: SummarySession) {
  return session.messages.filter(({ role }) => role === "assistant").at(-1)!;
}

function latestVersion(session: SummarySession) {
  return latestAssistant(session).versions!.at(-1)!;
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempts = 0; attempts < 100; attempts += 1) {
    if (predicate()) return;
    await Promise.resolve();
  }
  throw new Error("condition-timeout");
}
