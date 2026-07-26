import { PROVIDER_IDS, type ProviderId } from "../providers/schema.js";
import {
  SUMMARY_ROLES,
  type SummaryRoleId,
} from "./roles.js";

export interface SummaryVersion {
  id: string;
  createdAt: number;
  engineKind: "cli" | "byok";
  engineName: string;
  content: string;
  reasoning: string;
  status: "streaming" | "completed" | "cancelled" | "failed";
  errorCode?: string;
}

export interface SummaryMessage {
  id: string;
  role: "user" | "assistant";
  createdAt: number;
  content?: string;
  versions?: SummaryVersion[];
  currentVersionId?: string;
}

export interface SummarySession {
  schemaVersion: 1;
  id: string;
  sourceConversationId: string;
  sourceTurnId: string;
  title: string;
  roleId: SummaryRoleId;
  providerIds: ProviderId[];
  createdAt: number;
  updatedAt: number;
  contextRounds: number;
  messages: SummaryMessage[];
}

const safeIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const providerIds = new Set<string>(PROVIDER_IDS);
const roleIds = new Set<string>(SUMMARY_ROLES.map(({ id }) => id));

export function parseSummarySession(value: unknown): SummarySession {
  const session = object(value, "history-summary");
  if (
    session.schemaVersion !== 1
    || !safeId(session.id)
    || !safeId(session.sourceConversationId)
    || !safeId(session.sourceTurnId)
    || typeof session.title !== "string"
    || session.title.length > 512
    || !roleIds.has(String(session.roleId))
    || !providerArray(session.providerIds)
    || !timestamp(session.createdAt)
    || !timestamp(session.updatedAt)
    || !Number.isInteger(session.contextRounds)
    || (session.contextRounds as number) < 0
    || (session.contextRounds as number) > 20
    || !Array.isArray(session.messages)
    || session.messages.length > 1_000
  ) {
    throw new Error("history-summary");
  }
  const messages = session.messages.map(parseSummaryMessage);
  if (new Set(messages.map(({ id }) => id)).size !== messages.length) {
    throw new Error("history-summary-message");
  }
  return {
    schemaVersion: 1,
    id: session.id,
    sourceConversationId: session.sourceConversationId,
    sourceTurnId: session.sourceTurnId,
    title: session.title,
    roleId: session.roleId as SummaryRoleId,
    providerIds: [...session.providerIds] as ProviderId[],
    createdAt: session.createdAt as number,
    updatedAt: session.updatedAt as number,
    contextRounds: session.contextRounds as number,
    messages,
  };
}

export function parseSummaryMessage(value: unknown): SummaryMessage {
  const message = object(value, "history-summary-message");
  if (
    !safeId(message.id)
    || (message.role !== "user" && message.role !== "assistant")
    || !timestamp(message.createdAt)
    || (message.content !== undefined && typeof message.content !== "string")
    || (message.versions !== undefined && !Array.isArray(message.versions))
  ) {
    throw new Error("history-summary-message");
  }
  const versions = message.versions?.map(parseSummaryVersion);
  if (
    versions
    && (
      versions.length > 100
      || new Set(versions.map(({ id }) => id)).size !== versions.length
    )
  ) {
    throw new Error("history-summary-version");
  }
  if (
    message.role === "user"
    && (typeof message.content !== "string" || versions !== undefined)
  ) {
    throw new Error("history-summary-message");
  }
  if (
    message.role === "assistant"
    && (
      !versions
      || message.content !== undefined
      || (
        message.currentVersionId !== undefined
        && !versions.some(({ id }) => id === message.currentVersionId)
      )
    )
  ) {
    throw new Error("history-summary-message");
  }
  return {
    id: message.id,
    role: message.role,
    createdAt: message.createdAt as number,
    content: message.content as string | undefined,
    versions,
    currentVersionId: message.currentVersionId as string | undefined,
  };
}

export function parseSummaryVersion(value: unknown): SummaryVersion {
  const version = object(value, "history-summary-version");
  if (
    !safeId(version.id)
    || !timestamp(version.createdAt)
    || (version.engineKind !== "cli" && version.engineKind !== "byok")
    || typeof version.engineName !== "string"
    || typeof version.content !== "string"
    || typeof version.reasoning !== "string"
    || !["streaming", "completed", "cancelled", "failed"].includes(
      String(version.status),
    )
    || (version.errorCode !== undefined && typeof version.errorCode !== "string")
  ) {
    throw new Error("history-summary-version");
  }
  return {
    id: version.id,
    createdAt: version.createdAt as number,
    engineKind: version.engineKind,
    engineName: version.engineName,
    content: version.content,
    reasoning: version.reasoning,
    status: version.status as SummaryVersion["status"],
    errorCode: version.errorCode as string | undefined,
  };
}

function safeId(value: unknown): value is string {
  return typeof value === "string" && safeIdPattern.test(value);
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

function object(value: unknown, code: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(code);
  }
  return value as Record<string, unknown>;
}
