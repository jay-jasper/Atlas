import {
  PROVIDER_IDS,
  type ProviderId,
} from "../providers/schema.js";
import type { DebateSide } from "./debate-prompts.js";

export type DebatePhase = "idle" | "running" | "paused" | "finished";
export type DebateTurnPhase = "preparing" | "sending" | "waiting" | "collected";

export interface DebateSpeech {
  readonly round: number;
  readonly side: DebateSide;
  readonly providerId: ProviderId;
  readonly speech: string;
  readonly collectedAt: number;
}

export interface DebateState {
  readonly schemaVersion: 1;
  readonly phase: DebatePhase;
  readonly turnPhase: DebateTurnPhase;
  readonly topic: string;
  readonly totalRounds: number;
  readonly currentRound: number;
  readonly currentSide: DebateSide;
  readonly baseline?: string;
  readonly turns: readonly DebateSpeech[];
  readonly errorCode?: string;
  readonly runToken: number;
}

export type DebateAction =
  | {
    readonly type: "start";
    readonly topic: string;
    readonly totalRounds: number;
    readonly runToken: number;
  }
  | { readonly type: "baseline-captured"; readonly runToken: number; readonly baseline: string }
  | { readonly type: "sent"; readonly runToken: number }
  | {
    readonly type: "collected";
    readonly runToken: number;
    readonly providerId: ProviderId;
    readonly speech: string;
    readonly collectedAt: number;
  }
  | { readonly type: "failed"; readonly runToken: number; readonly errorCode: string }
  | { readonly type: "pause"; readonly runToken: number }
  | { readonly type: "resume" }
  | { readonly type: "stop"; readonly runToken: number }
  | { readonly type: "reset" };

const providerIds = new Set<string>(PROVIDER_IDS);
const phases = new Set<DebatePhase>(["idle", "running", "paused", "finished"]);
const turnPhases = new Set<DebateTurnPhase>([
  "preparing",
  "sending",
  "waiting",
  "collected",
]);

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function repairRoundCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 3;
  return Math.min(10, Math.max(1, Math.round(value)));
}

export function initialDebateState(): DebateState {
  return {
    schemaVersion: 1,
    phase: "idle",
    turnPhase: "preparing",
    topic: "",
    totalRounds: 3,
    currentRound: 0,
    currentSide: 0,
    turns: [],
    runToken: 0,
  };
}

export function repairDebateState(value: unknown): DebateState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return initialDebateState();
  }
  const raw = value as Record<string, unknown>;
  if (raw.schemaVersion !== 1) return initialDebateState();
  const phase = phases.has(raw.phase as DebatePhase)
    ? raw.phase as DebatePhase
    : "idle";
  const topic = typeof raw.topic === "string"
    && utf8Length(raw.topic) <= 32 * 1024
    ? raw.topic.trim()
    : "";
  if (phase !== "idle" && !topic) return initialDebateState();
  const totalRounds = repairRoundCount(raw.totalRounds);
  const turns = Array.isArray(raw.turns)
    ? raw.turns.flatMap((candidate): DebateSpeech[] => {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return [];
      const speech = candidate as Record<string, unknown>;
      if (
        !Number.isInteger(speech.round)
        || (speech.round as number) < 0
        || (speech.round as number) >= totalRounds
        || (speech.side !== 0 && speech.side !== 1)
        || !providerIds.has(String(speech.providerId))
        || typeof speech.speech !== "string"
        || !speech.speech.trim()
        || utf8Length(speech.speech) > 128 * 1024
        || typeof speech.collectedAt !== "number"
        || !Number.isFinite(speech.collectedAt)
        || speech.collectedAt < 0
      ) {
        return [];
      }
      return [{
        round: speech.round as number,
        side: speech.side,
        providerId: speech.providerId as ProviderId,
        speech: speech.speech.trim(),
        collectedAt: speech.collectedAt,
      }];
    })
    : [];
  const uniqueTurns = turns.filter((speech, index) =>
    turns.findIndex((candidate) =>
      candidate.round === speech.round && candidate.side === speech.side
    ) === index
  ).slice(0, totalRounds * 2);
  const currentRound = typeof raw.currentRound === "number"
    && Number.isInteger(raw.currentRound)
    ? Math.min(totalRounds, Math.max(0, raw.currentRound))
    : 0;
  const currentSide: DebateSide = raw.currentSide === 1 ? 1 : 0;
  const turnPhase = turnPhases.has(raw.turnPhase as DebateTurnPhase)
    ? raw.turnPhase as DebateTurnPhase
    : "preparing";
  const persistedToken = typeof raw.runToken === "number"
    && Number.isInteger(raw.runToken)
    && raw.runToken >= 0
    ? raw.runToken
    : 0;
  const repairedPhase = currentRound >= totalRounds
    ? "finished"
    : phase === "running" ? "paused" : phase;
  return {
    schemaVersion: 1,
    phase: repairedPhase,
    turnPhase,
    topic,
    totalRounds,
    currentRound,
    currentSide,
    baseline: typeof raw.baseline === "string"
      && utf8Length(raw.baseline) <= 128 * 1024
      ? raw.baseline
      : undefined,
    turns: uniqueTurns,
    errorCode: typeof raw.errorCode === "string"
      && utf8Length(raw.errorCode) <= 512
      ? raw.errorCode
      : undefined,
    runToken: phase === "running" ? persistedToken + 1 : persistedToken,
  };
}

export function reduceDebate(
  state: DebateState,
  action: DebateAction,
): DebateState {
  if (action.type === "reset") return initialDebateState();
  if (action.type !== "start" && action.type !== "resume") {
    if (action.runToken !== state.runToken) return state;
  }

  switch (action.type) {
  case "start": {
    if (state.phase !== "idle") illegal(state, action.type);
    const topic = action.topic.trim();
    if (!topic || utf8Length(topic) > 32 * 1024) {
      throw new Error("debate-topic-invalid");
    }
    if (!Number.isInteger(action.runToken) || action.runToken <= state.runToken) {
      throw new Error("debate-run-token-invalid");
    }
    return {
      schemaVersion: 1,
      phase: "running",
      turnPhase: "preparing",
      topic,
      totalRounds: repairRoundCount(action.totalRounds),
      currentRound: 0,
      currentSide: 0,
      turns: [],
      runToken: action.runToken,
    };
  }
  case "baseline-captured":
    requireTurn(state, "running", "preparing", action.type);
    if (utf8Length(action.baseline) > 128 * 1024) {
      throw new Error("debate-baseline-too-large");
    }
    return {
      ...state,
      turnPhase: "sending",
      baseline: action.baseline,
      errorCode: undefined,
    };
  case "sent":
    requireTurn(state, "running", "sending", action.type);
    return { ...state, turnPhase: "waiting", errorCode: undefined };
  case "collected": {
    requireTurn(state, "running", "waiting", action.type);
    const speech = action.speech.trim();
    if (
      !speech
      || utf8Length(speech) > 128 * 1024
      || !providerIds.has(action.providerId)
      || !Number.isFinite(action.collectedAt)
      || action.collectedAt < 0
    ) {
      throw new Error("debate-speech-invalid");
    }
    const turns = [...state.turns, {
      round: state.currentRound,
      side: state.currentSide,
      providerId: action.providerId,
      speech,
      collectedAt: action.collectedAt,
    }];
    if (state.currentSide === 0) {
      return {
        ...state,
        turnPhase: "preparing",
        currentSide: 1,
        baseline: undefined,
        turns,
        errorCode: undefined,
      };
    }
    const nextRound = state.currentRound + 1;
    if (nextRound >= state.totalRounds) {
      return {
        ...state,
        phase: "finished",
        turnPhase: "collected",
        currentRound: state.totalRounds,
        currentSide: 0,
        baseline: undefined,
        turns,
        errorCode: undefined,
      };
    }
    return {
      ...state,
      turnPhase: "preparing",
      currentRound: nextRound,
      currentSide: 0,
      baseline: undefined,
      turns,
      errorCode: undefined,
    };
  }
  case "failed":
    if (state.phase !== "running") illegal(state, action.type);
    if (!action.errorCode.trim() || utf8Length(action.errorCode) > 512) {
      throw new Error("debate-error-code-invalid");
    }
    return {
      ...state,
      phase: "paused",
      errorCode: action.errorCode,
      runToken: state.runToken + 1,
    };
  case "pause":
    if (state.phase !== "running") illegal(state, action.type);
    return {
      ...state,
      phase: "paused",
      runToken: state.runToken + 1,
    };
  case "resume":
    if (state.phase !== "paused") illegal(state, action.type);
    return {
      ...state,
      phase: "running",
      errorCode: undefined,
      runToken: state.runToken + 1,
    };
  case "stop":
    if (state.phase !== "running" && state.phase !== "paused") {
      illegal(state, action.type);
    }
    return {
      ...state,
      phase: "finished",
      runToken: state.runToken + 1,
    };
  }
}

function requireTurn(
  state: DebateState,
  phase: DebatePhase,
  turnPhase: DebateTurnPhase,
  action: string,
): void {
  if (state.phase !== phase || state.turnPhase !== turnPhase) illegal(state, action);
}

function illegal(state: DebateState, action: string): never {
  throw new Error(
    `illegal-debate-transition:${state.phase}:${state.turnPhase}:${action}`,
  );
}
