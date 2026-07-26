import { describe, expect, it } from "vitest";
import {
  initialDebateState,
  reduceDebate,
  repairDebateState,
  repairRoundCount,
} from "../src/workflows/debate.js";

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
