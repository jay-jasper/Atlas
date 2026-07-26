import { PROVIDER_IDS, type ProviderId } from "../providers/schema.js";

export type HistoryKind = "conversation" | "summary";

export interface HistoryIndexItem {
  id: string;
  kind: HistoryKind;
  title: string;
  createdAt: number;
  updatedAt: number;
  byteEstimate: number;
}

export interface HistoryPage {
  items: HistoryIndexItem[];
  nextCursor?: string;
}

export interface ConversationTurnRef {
  id: string;
  startedAt: number;
  completedAt?: number;
}

export interface ConversationRecord {
  schemaVersion: 1;
  id: string;
  title: string;
  providerIds: ProviderId[];
  createdAt: number;
  updatedAt: number;
  turns: ConversationTurnRef[];
}

export interface ConversationResponse {
  providerId: ProviderId;
  status: "collected" | "failed" | "cancelled";
  content?: string;
  errorCode?: string;
}

export interface TaskAssignmentHistoryItem {
  providerId: ProviderId;
  subtask: string;
  status: "collected" | "failed" | "cancelled";
  answer?: string;
  errorCode?: string;
}

export interface TaskAssignmentHistoryPayload {
  schemaVersion: 1;
  productMode: "task-assignment";
  goal: string;
  assignments: TaskAssignmentHistoryItem[];
}

export interface DebateHistorySide {
  side: "affirmative" | "negative";
  providerId: ProviderId;
  finalUrl?: string;
}

export interface DebateHistorySpeech {
  round: number;
  side: "affirmative" | "negative";
  providerId: ProviderId;
  speech: string;
  collectedAt: number;
}

export interface DebateHistoryPayload {
  schemaVersion: 1;
  productMode: "debate";
  topic: string;
  totalRounds: number;
  status: "paused" | "finished";
  sides: [DebateHistorySide, DebateHistorySide];
  speeches: DebateHistorySpeech[];
  errorCode?: string;
}

export type ProductHistoryPayload =
  | TaskAssignmentHistoryPayload
  | DebateHistoryPayload;

export interface ConversationTurn {
  schemaVersion: 1;
  id: string;
  conversationId: string;
  prompt: string;
  startedAt: number;
  completedAt?: number;
  responses: ConversationResponse[];
  product?: ProductHistoryPayload;
}

const providerIds = new Set<string>(PROVIDER_IDS);
const safeIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function isSafeHistoryId(value: unknown): value is string {
  return typeof value === "string" && safeIdPattern.test(value);
}

export function parseHistoryIndexItem(value: unknown): HistoryIndexItem {
  const item = object(value, "history-index");
  if (
    !isSafeHistoryId(item.id)
    || (item.kind !== "conversation" && item.kind !== "summary")
    || typeof item.title !== "string"
    || item.title.length > 512
    || !timestamp(item.createdAt)
    || !timestamp(item.updatedAt)
    || !Number.isInteger(item.byteEstimate)
    || (item.byteEstimate as number) < 0
  ) {
    throw new Error("history-index");
  }
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    createdAt: item.createdAt as number,
    updatedAt: item.updatedAt as number,
    byteEstimate: item.byteEstimate as number,
  };
}

export function parseConversationRecord(value: unknown): ConversationRecord {
  const record = object(value, "history-conversation");
  if (
    record.schemaVersion !== 1
    || !isSafeHistoryId(record.id)
    || typeof record.title !== "string"
    || record.title.length > 512
    || !providerArray(record.providerIds)
    || !timestamp(record.createdAt)
    || !timestamp(record.updatedAt)
    || !Array.isArray(record.turns)
    || record.turns.length > 10_000
  ) {
    throw new Error("history-conversation");
  }
  const turns = record.turns.map((value) => {
    const turn = object(value, "history-turn-ref");
    if (
      !isSafeHistoryId(turn.id)
      || !timestamp(turn.startedAt)
      || (turn.completedAt !== undefined && !timestamp(turn.completedAt))
    ) {
      throw new Error("history-turn-ref");
    }
    return {
      id: turn.id,
      startedAt: turn.startedAt as number,
      completedAt: turn.completedAt as number | undefined,
    };
  });
  if (new Set(turns.map(({ id }) => id)).size !== turns.length) {
    throw new Error("history-turn-ref");
  }
  return {
    schemaVersion: 1,
    id: record.id,
    title: record.title,
    providerIds: [...record.providerIds] as ProviderId[],
    createdAt: record.createdAt as number,
    updatedAt: record.updatedAt as number,
    turns,
  };
}

export function parseConversationTurn(value: unknown): ConversationTurn {
  const turn = object(value, "history-turn");
  if (
    turn.schemaVersion !== 1
    || !isSafeHistoryId(turn.id)
    || !isSafeHistoryId(turn.conversationId)
    || typeof turn.prompt !== "string"
    || !timestamp(turn.startedAt)
    || (turn.completedAt !== undefined && !timestamp(turn.completedAt))
    || !Array.isArray(turn.responses)
    || turn.responses.length > PROVIDER_IDS.length
  ) {
    throw new Error("history-turn");
  }
  const responses = turn.responses.map((value) => {
    const response = object(value, "history-response");
    if (
      !providerIds.has(String(response.providerId))
      || !["collected", "failed", "cancelled"].includes(String(response.status))
      || (response.content !== undefined && typeof response.content !== "string")
      || (response.errorCode !== undefined && typeof response.errorCode !== "string")
    ) {
      throw new Error("history-response");
    }
    return {
      providerId: response.providerId as ProviderId,
      status: response.status as ConversationResponse["status"],
      content: response.content as string | undefined,
      errorCode: response.errorCode as string | undefined,
    };
  });
  if (new Set(responses.map(({ providerId }) => providerId)).size !== responses.length) {
    throw new Error("history-response");
  }
  const product = turn.product === undefined
    ? undefined
    : parseProductHistory(turn.product);
  return {
    schemaVersion: 1,
    id: turn.id,
    conversationId: turn.conversationId,
    prompt: turn.prompt,
    startedAt: turn.startedAt as number,
    completedAt: turn.completedAt as number | undefined,
    responses,
    product,
  };
}

function parseProductHistory(value: unknown): ProductHistoryPayload {
  const payload = object(value, "history-product");
  if (payload.productMode === "debate") {
    return parseDebateHistory(payload);
  }
  if (
    payload.schemaVersion !== 1
    || payload.productMode !== "task-assignment"
    || typeof payload.goal !== "string"
    || !payload.goal.trim()
    || utf8Length(payload.goal) > 128 * 1024
    || !Array.isArray(payload.assignments)
    || payload.assignments.length < 1
    || payload.assignments.length > 4
  ) {
    throw new Error("history-product");
  }
  const assignments = payload.assignments.map((value) => {
    const assignment = object(value, "history-task-assignment");
    const status = String(assignment.status);
    if (
      !providerIds.has(String(assignment.providerId))
      || typeof assignment.subtask !== "string"
      || !assignment.subtask.trim()
      || utf8Length(assignment.subtask) > 32 * 1024
      || !["collected", "failed", "cancelled"].includes(status)
      || (
        status === "collected"
        && typeof assignment.answer !== "string"
      )
      || (
        status !== "collected"
        && assignment.answer !== undefined
      )
      || (
        status === "failed"
        && (
          typeof assignment.errorCode !== "string"
          || !assignment.errorCode.trim()
        )
      )
      || (
        assignment.errorCode !== undefined
        && (
          typeof assignment.errorCode !== "string"
          || utf8Length(assignment.errorCode) > 512
        )
      )
    ) {
      throw new Error("history-task-assignment");
    }
    return {
      providerId: assignment.providerId as ProviderId,
      subtask: assignment.subtask.trim(),
      status: status as TaskAssignmentHistoryItem["status"],
      answer: assignment.answer as string | undefined,
      errorCode: assignment.errorCode as string | undefined,
    };
  });
  if (
    new Set(assignments.map(({ providerId }) => providerId)).size
    !== assignments.length
  ) {
    throw new Error("history-task-assignment");
  }
  return {
    schemaVersion: 1,
    productMode: "task-assignment",
    goal: payload.goal.trim(),
    assignments,
  };
}

function parseDebateHistory(
  payload: Record<string, unknown>,
): DebateHistoryPayload {
  if (
    payload.schemaVersion !== 1
    || payload.productMode !== "debate"
    || typeof payload.topic !== "string"
    || !payload.topic.trim()
    || utf8Length(payload.topic) > 32 * 1024
    || !Number.isInteger(payload.totalRounds)
    || (payload.totalRounds as number) < 1
    || (payload.totalRounds as number) > 10
    || (payload.status !== "paused" && payload.status !== "finished")
    || !Array.isArray(payload.sides)
    || payload.sides.length !== 2
    || !Array.isArray(payload.speeches)
    || payload.speeches.length > 20
    || (
      payload.errorCode !== undefined
      && (
        typeof payload.errorCode !== "string"
        || utf8Length(payload.errorCode) > 512
      )
    )
  ) {
    throw new Error("history-debate");
  }
  const sides = payload.sides.map((value, index): DebateHistorySide => {
    const side = object(value, "history-debate-side");
    const expected = index === 0 ? "affirmative" : "negative";
    if (
      side.side !== expected
      || !providerIds.has(String(side.providerId))
      || (
        side.finalUrl !== undefined
        && (
          typeof side.finalUrl !== "string"
          || !side.finalUrl.startsWith("https://")
          || utf8Length(side.finalUrl) > 2_048
        )
      )
    ) {
      throw new Error("history-debate-side");
    }
    return {
      side: expected,
      providerId: side.providerId as ProviderId,
      finalUrl: side.finalUrl as string | undefined,
    };
  }) as [DebateHistorySide, DebateHistorySide];
  if (sides[0].providerId === sides[1].providerId) {
    throw new Error("history-debate-side");
  }
  const speeches = payload.speeches.map((value): DebateHistorySpeech => {
    const speech = object(value, "history-debate-speech");
    const sideIndex = speech.side === "affirmative" ? 0
      : speech.side === "negative" ? 1
      : -1;
    if (sideIndex < 0) throw new Error("history-debate-speech");
    const expectedSide = sides[sideIndex as 0 | 1];
    if (
      !Number.isInteger(speech.round)
      || (speech.round as number) < 0
      || (speech.round as number) >= (payload.totalRounds as number)
      || speech.providerId !== expectedSide.providerId
      || typeof speech.speech !== "string"
      || !speech.speech.trim()
      || utf8Length(speech.speech) > 128 * 1024
      || !timestamp(speech.collectedAt)
    ) {
      throw new Error("history-debate-speech");
    }
    return {
      round: speech.round as number,
      side: speech.side as DebateHistorySpeech["side"],
      providerId: speech.providerId as ProviderId,
      speech: speech.speech.trim(),
      collectedAt: speech.collectedAt as number,
    };
  });
  if (
    new Set(speeches.map(({ round, side }) => `${round}:${side}`)).size
    !== speeches.length
  ) {
    throw new Error("history-debate-speech");
  }
  return {
    schemaVersion: 1,
    productMode: "debate",
    topic: payload.topic.trim(),
    totalRounds: payload.totalRounds as number,
    status: payload.status,
    sides,
    speeches,
    errorCode: payload.errorCode as string | undefined,
  };
}

function providerArray(value: unknown): value is ProviderId[] {
  return Array.isArray(value)
    && value.length >= 1
    && value.length <= PROVIDER_IDS.length
    && value.every((id) => providerIds.has(String(id)))
    && new Set(value).size === value.length;
}

function timestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}

function object(value: unknown, code: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(code);
  }
  return value as Record<string, unknown>;
}
