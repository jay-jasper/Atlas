import {
  PROVIDER_IDS,
  type ProviderId,
} from "../providers/schema.js";
import { providerById } from "../providers/catalog.js";
import {
  baselinePlan,
  inputPlan,
  sendPlan,
} from "../automation/plans.js";
import {
  collectPane,
  type CollectionOptions,
} from "../automation/collection.js";
import type { AutomationPort } from "../automation/transaction.js";
import type {
  PaneTarget,
} from "../state/model.js";
import type { WorkspaceHistoryState } from "../history/repository.js";
import { isSafeHistoryId } from "../history/models.js";
import {
  buildDebatePrompt,
  type DebateSide,
} from "./debate-prompts.js";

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

export interface DebateStorage {
  getItem<T>(key: string): Promise<T | undefined>;
  setItem(key: string, value: unknown): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface DebateHistoryPort {
  recordWorkspaceState(state: WorkspaceHistoryState): Promise<void>;
}

export interface DebateExecutionPort extends AutomationPort {
  currentUrl?(target: PaneTarget): Promise<string | undefined>;
}

export interface DebateControllerDependencies {
  readonly port: DebateExecutionPort;
  readonly storage: DebateStorage;
  readonly history: DebateHistoryPort;
  readonly now: () => number;
  readonly createId: () => string;
  readonly collectionOptions?: CollectionOptions;
}

const providerIds = new Set<string>(PROVIDER_IDS);
const phases = new Set<DebatePhase>(["idle", "running", "paused", "finished"]);
const turnPhases = new Set<DebateTurnPhase>([
  "preparing",
  "sending",
  "waiting",
  "collected",
]);
const MAX_TOTAL_SPEECH_BYTES = 512 * 1024;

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
  let repairedSpeechBytes = 0;
  const uniqueTurns = turns.filter((speech, index) =>
    turns.findIndex((candidate) =>
      candidate.round === speech.round && candidate.side === speech.side
    ) === index
  ).filter(({ speech }) => {
    repairedSpeechBytes += utf8Length(speech);
    return repairedSpeechBytes <= MAX_TOTAL_SPEECH_BYTES;
  }).slice(0, totalRounds * 2);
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
    const speechBytes = utf8Length(speech);
    if (
      !speech
      || speechBytes > 128 * 1024
      || state.turns.reduce(
        (total, turn) => total + utf8Length(turn.speech),
        speechBytes,
      ) > MAX_TOTAL_SPEECH_BYTES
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

interface DebateCheckpoint {
  readonly schemaVersion: 1;
  readonly sessionId: string;
  readonly state: DebateState;
  readonly targets: readonly PaneTarget[];
  readonly finalUrls: Readonly<Record<string, string>>;
}

const CHECKPOINT_KEY = "multichat:debate:checkpoint:v1";
const MAX_CHECKPOINT_BYTES = 1024 * 1024;

function codeFrom(error: unknown, fallback = "debate-automation-failed"): string {
  if (
    error
    && typeof error === "object"
    && "code" in error
    && typeof error.code === "string"
  ) {
    return error.code;
  }
  return fallback;
}

function targetPair(value: readonly PaneTarget[]): [PaneTarget, PaneTarget] {
  if (
    value.length !== 2
    || value[0].paneId === value[1].paneId
    || value[0].providerId === value[1].providerId
  ) {
    throw new Error("debate-requires-two-distinct-targets");
  }
  for (const target of value) providerById(target.providerId);
  return [
    { ...value[0] },
    { ...value[1] },
  ];
}

export class DebateController {
  private state = initialDebateState();
  private readonly listeners = new Set<(state: DebateState) => void>();
  private targets?: [PaneTarget, PaneTarget];
  private sessionId?: string;
  private finalUrls: Record<string, string> = {};
  private controller?: AbortController;
  private runTask?: Promise<void>;
  private disposed = false;

  constructor(private readonly dependencies: DebateControllerDependencies) {}

  snapshot(): DebateState {
    return this.state;
  }

  targetSnapshot(): readonly PaneTarget[] {
    return this.targets?.map((target) => ({ ...target })) ?? [];
  }

  historyId(): string | undefined {
    return this.sessionId;
  }

  subscribe(listener: (state: DebateState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  async restore(): Promise<boolean> {
    this.ensureUsable();
    if (this.state.phase !== "idle") throw new Error("debate-restore-unavailable");
    const value = await this.dependencies.storage.getItem<unknown>(CHECKPOINT_KEY);
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const checkpoint = value as Record<string, unknown>;
    if (
      checkpoint.schemaVersion !== 1
      || !isSafeHistoryId(checkpoint.sessionId)
      || !Array.isArray(checkpoint.targets)
    ) {
      throw new Error("debate-checkpoint-invalid");
    }
    const restoredTargets = checkpoint.targets.map((value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("debate-checkpoint-invalid");
      }
      const target = value as Record<string, unknown>;
      if (
        typeof target.paneId !== "string"
        || !target.paneId.trim()
        || typeof target.providerId !== "string"
        || !PROVIDER_IDS.includes(target.providerId as ProviderId)
      ) {
        throw new Error("debate-checkpoint-invalid");
      }
      const providerId = target.providerId as ProviderId;
      return {
        paneId: target.paneId,
        providerId,
        selectorVersion: providerById(providerId).selectorVersion,
      };
    });
    this.targets = targetPair(restoredTargets);
    this.sessionId = checkpoint.sessionId;
    this.state = repairDebateState(checkpoint.state);
    this.finalUrls = safeFinalUrls(checkpoint.finalUrls, this.targets);
    this.emit();
    return true;
  }

  async start(
    topic: string,
    totalRounds: number,
    targets: readonly PaneTarget[],
  ): Promise<void> {
    this.ensureUsable();
    this.targets = targetPair(targets);
    const sessionId = this.dependencies.createId();
    if (!isSafeHistoryId(sessionId)) throw new Error("debate-id-invalid");
    this.sessionId = sessionId;
    this.finalUrls = {};
    await this.transition({
      type: "start",
      topic,
      totalRounds,
      runToken: this.state.runToken + 1,
    });
    this.launch();
  }

  async pause(): Promise<void> {
    if (this.state.phase !== "running") {
      throw new Error(`debate-pause-unavailable:${this.state.phase}`);
    }
    const token = this.state.runToken;
    this.controller?.abort();
    await this.transition({ type: "pause", runToken: token });
    await this.settled();
  }

  async resume(): Promise<void> {
    if (this.state.phase !== "paused") {
      throw new Error(`debate-resume-unavailable:${this.state.phase}`);
    }
    await this.transition({ type: "resume" });
    this.launch();
  }

  retry(): Promise<void> {
    if (!this.state.errorCode) {
      return Promise.reject(new Error("debate-retry-unavailable"));
    }
    return this.resume();
  }

  async stop(): Promise<void> {
    if (this.state.phase !== "running" && this.state.phase !== "paused") {
      throw new Error(`debate-stop-unavailable:${this.state.phase}`);
    }
    const token = this.state.runToken;
    this.controller?.abort();
    await this.transition({ type: "stop", runToken: token });
    await this.settled();
    await this.captureFinalUrls();
    await this.checkpoint();
  }

  async reset(): Promise<void> {
    this.controller?.abort();
    await this.settled();
    this.state = reduceDebate(this.state, { type: "reset" });
    this.targets = undefined;
    this.sessionId = undefined;
    this.finalUrls = {};
    this.emit();
    await this.dependencies.storage.removeItem(CHECKPOINT_KEY);
  }

  async settled(): Promise<void> {
    await this.runTask;
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    if (this.state.phase === "running") await this.pause();
    else await this.settled();
    this.listeners.clear();
    this.disposed = true;
  }

  private launch(): void {
    const targets = this.targets;
    if (!targets || !this.sessionId) throw new Error("debate-session-missing");
    const controller = new AbortController();
    this.controller = controller;
    const token = this.state.runToken;
    this.runTask = this.execute(token, targets, controller.signal);
  }

  private async execute(
    token: number,
    targets: [PaneTarget, PaneTarget],
    signal: AbortSignal,
  ): Promise<void> {
    try {
      while (
        !signal.aborted
        && this.state.phase === "running"
        && this.state.runToken === token
      ) {
        const target = targets[this.state.currentSide];
        if (this.state.turnPhase === "preparing") {
          let baseline = "";
          try {
            baseline = (await this.dependencies.port.run(
              baselinePlan(target, signal),
            )).output ?? "";
          } catch (error) {
            if (codeFrom(error) !== "webview-selector-missing") throw error;
          }
          if (!this.active(token, signal)) return;
          await this.transition({
            type: "baseline-captured",
            runToken: token,
            baseline,
          });
        }
        if (this.state.turnPhase === "sending") {
          const prompt = buildDebatePrompt({
            topic: this.state.topic,
            round: this.state.currentRound,
            side: this.state.currentSide,
            totalRounds: this.state.totalRounds,
            opposingSpeech: this.opposingSpeech(),
          });
          await this.dependencies.port.run(inputPlan(target, prompt, signal));
          await this.dependencies.port.delay(
            providerById(target.providerId).postFillDelayMs,
            signal,
          );
          await this.dependencies.port.run(sendPlan(target, signal));
          if (!this.active(token, signal)) return;
          await this.transition({ type: "sent", runToken: token });
        }
        if (this.state.turnPhase === "waiting") {
          const speech = await collectPane(
            this.dependencies.port,
            target,
            this.state.baseline ?? "",
            signal,
            () => {},
            this.dependencies.collectionOptions,
          );
          if (!this.active(token, signal)) return;
          await this.transition({
            type: "collected",
            runToken: token,
            providerId: target.providerId,
            speech,
            collectedAt: this.dependencies.now(),
          });
          if (this.finished()) {
            await this.captureFinalUrls();
            await this.checkpoint();
            return;
          }
        }
      }
    } catch (error) {
      if (!this.active(token, signal)) return;
      await this.transition({
        type: "failed",
        runToken: token,
        errorCode: codeFrom(error),
      });
    }
  }

  private active(token: number, signal: AbortSignal): boolean {
    return !signal.aborted
      && this.state.phase === "running"
      && this.state.runToken === token;
  }

  private finished(): boolean {
    return this.state.phase === "finished";
  }

  private opposingSpeech(): string {
    const expectedRound = this.state.currentSide === 0
      ? this.state.currentRound - 1
      : this.state.currentRound;
    const expectedSide: DebateSide = this.state.currentSide === 0 ? 1 : 0;
    return [...this.state.turns].reverse().find(({ round, side }) =>
      round === expectedRound && side === expectedSide
    )?.speech ?? "";
  }

  private async transition(action: DebateAction): Promise<void> {
    this.state = reduceDebate(this.state, action);
    this.emit();
    await this.checkpoint();
  }

  private async checkpoint(): Promise<void> {
    const targets = this.targets;
    const sessionId = this.sessionId;
    if (!targets || !sessionId || this.state.phase === "idle") return;
    const checkpoint: DebateCheckpoint = {
      schemaVersion: 1,
      sessionId,
      state: this.state,
      targets,
      finalUrls: this.finalUrls,
    };
    if (utf8Length(JSON.stringify(checkpoint)) > MAX_CHECKPOINT_BYTES) {
      throw Object.assign(new Error("debate-checkpoint-too-large"), {
        code: "debate-checkpoint-too-large",
      });
    }
    await this.dependencies.storage.setItem(CHECKPOINT_KEY, checkpoint);
    if (this.state.turns.length > 0 || this.state.phase !== "running") {
      await this.dependencies.history.recordWorkspaceState(
        this.historyState(targets, sessionId),
      );
    }
  }

  private historyState(
    targets: [PaneTarget, PaneTarget],
    sessionId: string,
  ): WorkspaceHistoryState {
    const panes = targets.map((target, side) => {
      const speeches = this.state.turns.filter((speech) => speech.side === side);
      if (speeches.length === 0) {
        return {
          providerId: target.providerId,
          status: "failed" as const,
          errorCode: this.state.errorCode ?? "debate-incomplete",
        };
      }
      return {
        providerId: target.providerId,
        status: "collected" as const,
        content: speeches.map((speech) =>
          `【第 ${speech.round + 1} 轮·${side === 0 ? "正方" : "反方"}】\n${speech.speech}`
        ).join("\n\n"),
      };
    });
    return {
      token: sessionId,
      phase: this.state.phase === "finished" ? "completed" : "partial",
      prompt: this.state.topic,
      panes,
      product: {
        schemaVersion: 1,
        productMode: "debate",
        topic: this.state.topic,
        totalRounds: this.state.totalRounds,
        status: this.state.phase === "finished" ? "finished" : "paused",
        sides: [
          {
            side: "affirmative",
            providerId: targets[0].providerId,
            finalUrl: this.finalUrls[targets[0].paneId],
          },
          {
            side: "negative",
            providerId: targets[1].providerId,
            finalUrl: this.finalUrls[targets[1].paneId],
          },
        ],
        speeches: this.state.turns.map((speech) => ({
          round: speech.round,
          side: speech.side === 0 ? "affirmative" : "negative",
          providerId: speech.providerId,
          speech: speech.speech,
          collectedAt: speech.collectedAt,
        })),
        errorCode: this.state.errorCode,
      },
    };
  }

  private async captureFinalUrls(): Promise<void> {
    if (!this.dependencies.port.currentUrl || !this.targets) return;
    for (const target of this.targets) {
      try {
        const url = await this.dependencies.port.currentUrl(target);
        if (url && safeProviderUrl(url, target.providerId)) {
          this.finalUrls[target.paneId] = url;
        }
      } catch {
        // Final URLs are optional metadata.
      }
    }
  }

  private ensureUsable(): void {
    if (this.disposed) throw new Error("debate-controller-disposed");
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.state);
  }
}

function safeProviderUrl(url: string, providerId: ProviderId): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || url.length > 2_048) return false;
    return providerById(providerId).allowedHosts.some((host) =>
      parsed.hostname === host || parsed.hostname.endsWith(`.${host}`)
    );
  } catch {
    return false;
  }
}

function safeFinalUrls(
  value: unknown,
  targets: [PaneTarget, PaneTarget],
): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  return Object.fromEntries(targets.flatMap((target) => {
    const url = raw[target.paneId];
    return typeof url === "string" && safeProviderUrl(url, target.providerId)
      ? [[target.paneId, url]]
      : [];
  }));
}
