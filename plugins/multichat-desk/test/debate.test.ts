import { describe, expect, it } from "vitest";
import {
  DebateController,
  initialDebateState,
  reduceDebate,
  repairDebateState,
  repairRoundCount,
  type DebateHistoryPort,
  type DebateStorage,
} from "../src/workflows/debate.js";
import type {
  WebViewAutomationPlan,
  WebViewAutomationResult,
} from "../src/automation/plans.js";
import type { PaneTarget } from "../src/state/model.js";
import type { WorkspaceHistoryState } from "../src/history/repository.js";

const debateTargets: [PaneTarget, PaneTarget] = [
  { paneId: "slot-0-chatgpt", providerId: "chatgpt", selectorVersion: 17 },
  { paneId: "slot-1-gemini", providerId: "gemini", selectorVersion: 17 },
];

class DebateMemoryStorage implements DebateStorage {
  value?: unknown;
  readonly writes: unknown[] = [];
  async getItem<T>() { return this.value as T | undefined; }
  async setItem(_key: string, value: unknown) {
    this.value = structuredClone(value);
    this.writes.push(structuredClone(value));
  }
  async removeItem() { this.value = undefined; }
}

class DebateMemoryHistory implements DebateHistoryPort {
  readonly states: WorkspaceHistoryState[] = [];
  async recordWorkspaceState(state: WorkspaceHistoryState) {
    this.states.push(structuredClone(state));
  }
}

class DebateFakePort {
  readonly plans: WebViewAutomationPlan[] = [];
  readonly sends: string[] = [];
  readonly prompts: string[] = [];
  readonly latest = new Map<string, string>([
    [debateTargets[0].paneId, "old-a"],
    [debateTargets[1].paneId, "old-b"],
  ]);
  readonly answers = new Map<string, string[]>([
    [debateTargets[0].paneId, ["affirmative-1", "affirmative-2"]],
    [debateTargets[1].paneId, ["negative-1", "negative-2"]],
  ]);
  readonly awaiting = new Set<string>();
  readonly stable = new Set<string>();
  holdCollection = false;
  keepBaseline = false;
  now = 0;

  async run(plan: WebViewAutomationPlan): Promise<WebViewAutomationResult> {
    this.plans.push(plan);
    const replacement = plan.steps.find((step) => step.kind === "replaceText");
    if (replacement?.kind === "replaceText") {
      this.prompts.push(replacement.value);
      return { nodeId: plan.nodeId, completedSteps: plan.steps.length };
    }
    if (plan.steps.some((step) => step.kind === "click")) {
      this.sends.push(plan.nodeId);
      this.awaiting.add(plan.nodeId);
      if (!this.keepBaseline) {
        const next = this.answers.get(plan.nodeId)?.shift();
        if (next) this.latest.set(plan.nodeId, next);
      }
      return { nodeId: plan.nodeId, completedSteps: plan.steps.length };
    }
    if (plan.steps[0]?.kind === "waitForStableContent") {
      this.stable.add(plan.nodeId);
      return { nodeId: plan.nodeId, completedSteps: 1 };
    }
    if (plan.steps[0]?.kind === "extract") {
      if (this.awaiting.has(plan.nodeId) && this.holdCollection) {
        return new Promise((resolve, reject) => {
          plan.signal?.addEventListener("abort", () => {
            reject(Object.assign(new Error("aborted"), { code: "aborted" }));
          }, { once: true });
          void resolve;
        });
      }
      const output = this.latest.get(plan.nodeId) ?? "";
      if (this.stable.delete(plan.nodeId)) this.awaiting.delete(plan.nodeId);
      return { nodeId: plan.nodeId, completedSteps: 1, output };
    }
    return { nodeId: plan.nodeId, completedSteps: plan.steps.length };
  }

  async delay(_ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw Object.assign(new Error("aborted"), { code: "aborted" });
    this.now += 1;
  }
}

describe("debate state", () => {
  it("repairs round counts and persisted running work", () => {
    expect([
      repairRoundCount(-1),
      repairRoundCount(1),
      repairRoundCount(7.7),
      repairRoundCount(99),
    ]).toEqual([1, 1, 8, 10]);

    const repaired = repairDebateState({
      schemaVersion: 1,
      phase: "running",
      turnPhase: "waiting",
      topic: "topic",
      totalRounds: 3,
      currentRound: 1,
      currentSide: 0,
      baseline: "old",
      turns: [
        { round: 0, side: 0, providerId: "chatgpt", speech: "argument", collectedAt: 1 },
        { round: 0, side: 1, providerId: "gemini", speech: "   ", collectedAt: 2 },
      ],
      runToken: 4,
    });

    expect(repaired.phase).toBe("paused");
    expect(repaired.turnPhase).toBe("waiting");
    expect(repaired.turns).toHaveLength(1);
    expect(repaired.runToken).toBe(5);
  });

  it("advances affirmative then negative without placeholder speeches", () => {
    let state = reduceDebate(initialDebateState(), {
      type: "start",
      topic: "topic",
      totalRounds: 2,
      runToken: 1,
    });
    state = reduceDebate(state, {
      type: "baseline-captured",
      runToken: 1,
      baseline: "old-a",
    });
    state = reduceDebate(state, { type: "sent", runToken: 1 });
    state = reduceDebate(state, {
      type: "collected",
      runToken: 1,
      providerId: "chatgpt",
      speech: "affirmative opening",
      collectedAt: 10,
    });

    expect(state).toMatchObject({
      phase: "running",
      turnPhase: "preparing",
      currentRound: 0,
      currentSide: 1,
    });
    expect(state.turns).toHaveLength(1);

    state = reduceDebate(state, {
      type: "failed",
      runToken: 1,
      errorCode: "collection-timeout",
    });
    expect(state.phase).toBe("paused");
    expect(state.currentSide).toBe(1);
    expect(state.turns).toHaveLength(1);
  });

  it("preserves sent versus unsent recovery and rejects stale run tokens", () => {
    const started = reduceDebate(initialDebateState(), {
      type: "start",
      topic: "topic",
      totalRounds: 3,
      runToken: 7,
    });
    const unsent = reduceDebate(started, { type: "pause", runToken: 7 });
    expect(unsent).toMatchObject({ phase: "paused", turnPhase: "preparing" });

    let sent = reduceDebate(started, {
      type: "baseline-captured",
      runToken: 7,
      baseline: "old",
    });
    sent = reduceDebate(sent, { type: "sent", runToken: 7 });
    sent = reduceDebate(sent, { type: "pause", runToken: 7 });
    expect(sent).toMatchObject({ phase: "paused", turnPhase: "waiting" });

    const stale = reduceDebate(sent, {
      type: "collected",
      runToken: 6,
      providerId: "chatgpt",
      speech: "late",
      collectedAt: 1,
    });
    expect(stale).toBe(sent);
  });

  it("finishes naturally, supports stop, and resets cleanly", () => {
    let state = reduceDebate(initialDebateState(), {
      type: "start",
      topic: "topic",
      totalRounds: 1,
      runToken: 1,
    });
    for (const [side, providerId] of [[0, "chatgpt"], [1, "gemini"]] as const) {
      state = reduceDebate(state, {
        type: "baseline-captured",
        runToken: 1,
        baseline: `old-${side}`,
      });
      state = reduceDebate(state, { type: "sent", runToken: 1 });
      state = reduceDebate(state, {
        type: "collected",
        runToken: 1,
        providerId,
        speech: `speech-${side}`,
        collectedAt: side + 1,
      });
    }
    expect(state.phase).toBe("finished");
    expect(state.turns).toHaveLength(2);

    const stopped = reduceDebate(
      reduceDebate(initialDebateState(), {
        type: "start",
        topic: "another",
        totalRounds: 3,
        runToken: 2,
      }),
      { type: "stop", runToken: 2 },
    );
    expect(stopped.phase).toBe("finished");
    expect(reduceDebate(stopped, { type: "reset" })).toEqual(initialDebateState());
  });

  it("rejects illegal transitions", () => {
    expect(() => reduceDebate(initialDebateState(), {
      type: "sent",
      runToken: 0,
    })).toThrow("illegal-debate-transition");
  });
});

describe("DebateController", () => {
  it("checkpoints every phase, alternates panes, and finishes with real speeches", async () => {
    const port = new DebateFakePort();
    const storage = new DebateMemoryStorage();
    const history = new DebateMemoryHistory();
    const controller = new DebateController({
      port,
      storage,
      history,
      now: () => 100 + storage.writes.length,
      createId: () => "debate-1",
      collectionOptions: {
        now: () => port.now,
        budgetMs: 20,
        pollMs: 1,
      },
    });

    await controller.start("AI should be regulated", 2, debateTargets);
    await controller.settled();

    expect(controller.snapshot().phase).toBe("finished");
    expect(controller.snapshot().turns.map(({ side, speech }) => [side, speech]))
      .toEqual([
        [0, "affirmative-1"],
        [1, "negative-1"],
        [0, "affirmative-2"],
        [1, "negative-2"],
      ]);
    expect(port.sends).toEqual([
      debateTargets[0].paneId,
      debateTargets[1].paneId,
      debateTargets[0].paneId,
      debateTargets[1].paneId,
    ]);
    expect(port.prompts[1]).toContain("affirmative-1");
    expect(port.prompts[2]).toContain("negative-1");
    expect(storage.writes.length).toBeGreaterThanOrEqual(13);
    expect(history.states.at(-1)?.product).toMatchObject({
      productMode: "debate",
      topic: "AI should be regulated",
      status: "finished",
    });
  });

  it("resumes waiting by collecting without sending a second time", async () => {
    const port = new DebateFakePort();
    port.holdCollection = true;
    const controller = new DebateController({
      port,
      storage: new DebateMemoryStorage(),
      history: new DebateMemoryHistory(),
      now: () => 1,
      createId: () => "debate-2",
    });
    await controller.start("topic", 1, debateTargets);
    await waitForDebate(controller, (state) => state.turnPhase === "waiting");

    await controller.pause();
    await controller.settled();
    expect(controller.snapshot()).toMatchObject({
      phase: "paused",
      turnPhase: "waiting",
      currentRound: 0,
      currentSide: 0,
    });
    expect(port.sends).toHaveLength(1);

    port.holdCollection = false;
    await controller.resume();
    await controller.settled();
    expect(port.sends.filter((paneId) => paneId === debateTargets[0].paneId))
      .toHaveLength(1);
    expect(controller.snapshot().turns[0]?.speech).toBe("affirmative-1");
  });

  it("pauses the same turn on timeout without appending placeholders", async () => {
    const port = new DebateFakePort();
    port.keepBaseline = true;
    const controller = new DebateController({
      port,
      storage: new DebateMemoryStorage(),
      history: new DebateMemoryHistory(),
      now: () => 1,
      createId: () => "debate-3",
      collectionOptions: {
        now: () => port.now,
        budgetMs: 2,
        pollMs: 1,
      },
    });

    await controller.start("topic", 1, debateTargets);
    await controller.settled();

    expect(controller.snapshot()).toMatchObject({
      phase: "paused",
      turnPhase: "waiting",
      currentRound: 0,
      currentSide: 0,
      errorCode: "collection-timeout",
    });
    expect(controller.snapshot().turns).toEqual([]);
  });

  it("restores a sent checkpoint as paused and resumes without resending", async () => {
    const storage = new DebateMemoryStorage();
    const firstPort = new DebateFakePort();
    firstPort.holdCollection = true;
    const first = new DebateController({
      port: firstPort,
      storage,
      history: new DebateMemoryHistory(),
      now: () => 1,
      createId: () => "debate-restore",
    });
    await first.start("topic", 1, debateTargets);
    await waitForDebate(first, (state) => state.turnPhase === "waiting");
    await first.pause();
    await first.settled();

    const resumedPort = new DebateFakePort();
    resumedPort.latest.set(debateTargets[0].paneId, "affirmative-restored");
    const restored = new DebateController({
      port: resumedPort,
      storage,
      history: new DebateMemoryHistory(),
      now: () => 2,
      createId: () => "unused",
    });
    expect(await restored.restore()).toBe(true);
    expect(restored.snapshot()).toMatchObject({
      phase: "paused",
      turnPhase: "waiting",
      currentSide: 0,
    });

    await restored.resume();
    await restored.settled();

    expect(resumedPort.sends.filter((id) => id === debateTargets[0].paneId))
      .toHaveLength(0);
    expect(restored.snapshot().turns[0]?.speech).toBe("affirmative-restored");
    expect(JSON.stringify(storage.value)).not.toMatch(
      /AbortSignal|fileHandle|webView/i,
    );
  });
});

async function waitForDebate(
  controller: DebateController,
  predicate: (state: ReturnType<DebateController["snapshot"]>) => boolean,
): Promise<void> {
  if (predicate(controller.snapshot())) return;
  await new Promise<void>((resolve) => {
    const unsubscribe = controller.subscribe((state) => {
      if (!predicate(state)) return;
      unsubscribe();
      resolve();
    });
  });
}
