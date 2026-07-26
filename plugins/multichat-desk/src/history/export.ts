import {
  type SaveHandle,
  type SaveResult,
  type SaveStart,
} from "@atlas/api";
import { providerById } from "../providers/catalog.js";
import {
  PROVIDER_IDS,
  type ProviderId,
} from "../providers/schema.js";
import {
  truncateUtf8,
  utf8Length,
} from "../summaries/context.js";
import type {
  SummaryMessage,
  SummarySession,
  SummaryVersion,
} from "../summaries/models.js";
import { summaryRoleById } from "../summaries/roles.js";
import type {
  ConversationRecord,
  ConversationTurn,
} from "./models.js";

const SAVE_CHUNK_BYTES = 64 * 1_024;
const SAVE_TOTAL_BYTES = 16 * 1_024 * 1_024;

export interface MarkdownSaveHost {
  beginSave(request: SaveStart): Promise<SaveHandle | undefined>;
  appendSave(id: string, index: number, chunk: string): Promise<void>;
  finishSave(id: string): Promise<SaveResult>;
  cancelSave(id: string): Promise<void>;
}

export interface MarkdownSaveOutcome {
  cancelled: boolean;
  fileName?: string;
}

export interface ConversationExport {
  conversation: ConversationRecord;
  turns: readonly ConversationTurn[];
}

interface FrozenSummarySource {
  providerId: ProviderId;
  providerName: string;
  content: string;
}

interface FrozenSummarySnapshot {
  question: string;
  sources: FrozenSummarySource[];
}

export function conversationMarkdown(input: ConversationExport): string {
  const { conversation } = input;
  const turns = [...input.turns].sort((left, right) => (
    left.startedAt - right.startedAt || left.id.localeCompare(right.id)
  ));
  const lines = reportHeader(
    conversation.title,
    conversation.createdAt,
    conversation.updatedAt,
  );

  turns.forEach((turn, turnIndex) => {
    if (turnIndex === 0) {
      section(lines, "Original question", turn.prompt);
    } else {
      lines.push("### Follow-up", sanitizeMarkdown(turn.prompt), "");
    }
    for (const response of turn.responses) {
      if (response.status !== "collected" || response.content === undefined) continue;
      section(
        lines,
        providerById(response.providerId).name,
        response.content,
      );
    }
  });
  return finishReport(lines);
}

export function summaryMarkdown(
  session: SummarySession,
  includeReasoning = false,
): string {
  const snapshot = frozenSummarySnapshot(session.messages[0]?.content);
  const lines = reportHeader(session.title, session.createdAt, session.updatedAt);
  section(lines, "Original question", snapshot.question);
  for (const source of snapshot.sources) {
    section(lines, providerById(source.providerId).name, source.content);
  }

  const firstAssistantIndex = session.messages.findIndex(
    ({ role }) => role === "assistant",
  );
  const firstAssistant = firstAssistantIndex >= 0
    ? session.messages[firstAssistantIndex]
    : undefined;
  const firstVersion = firstAssistant
    ? currentCompletedVersion(firstAssistant)
    : undefined;
  lines.push(`## ${safeHeading(summaryRoleById(session.roleId).name)}`, "");
  if (firstVersion) {
    lines.push(sanitizeMarkdown(firstVersion.content), "");
    appendReasoning(lines, firstVersion, includeReasoning);
  }

  let pendingFollowUp: string | undefined;
  for (
    let index = Math.max(1, firstAssistantIndex + 1);
    index < session.messages.length;
    index += 1
  ) {
    const message = session.messages[index];
    if (message.role === "user") {
      pendingFollowUp = message.content;
      continue;
    }
    const version = currentCompletedVersion(message);
    if (!pendingFollowUp && !version) continue;
    lines.push("### Follow-up", "");
    if (pendingFollowUp) {
      lines.push("**User**", "", sanitizeMarkdown(pendingFollowUp), "");
    }
    if (version) {
      lines.push("**Assistant**", "", sanitizeMarkdown(version.content), "");
      appendReasoning(lines, version, includeReasoning);
    }
    pendingFollowUp = undefined;
  }
  if (pendingFollowUp) {
    lines.push("### Follow-up", "", "**User**", "", sanitizeMarkdown(pendingFollowUp), "");
  }
  return finishReport(lines);
}

export async function saveMarkdownReport(
  host: MarkdownSaveHost,
  suggestedName: string,
  markdown: string,
  cancelledIsError = false,
): Promise<MarkdownSaveOutcome> {
  const totalBytes = utf8Length(markdown);
  if (totalBytes > SAVE_TOTAL_BYTES) throw new Error("save-report-too-large");
  const handle = await host.beginSave({
    suggestedName,
    contentType: "text/markdown",
    totalBytes,
  });
  if (!handle) {
    if (cancelledIsError) throw new Error("save-cancelled");
    return { cancelled: true };
  }

  let finished = false;
  try {
    const chunks = utf8Chunks(markdown, SAVE_CHUNK_BYTES);
    for (let index = 0; index < chunks.length; index += 1) {
      await host.appendSave(handle.id, index, chunks[index]);
    }
    const result = await host.finishSave(handle.id);
    finished = true;
    return { cancelled: false, fileName: result.fileName };
  } finally {
    if (!finished) {
      await host.cancelSave(handle.id).catch(() => {});
    }
  }
}

export function markdownFileName(title: string): string {
  const stem = [...title.trim()]
    .map((character) => (
      character === "/" || character === "\\" || character === ":"
        ? "-"
        : character
    ))
    .join("")
    .replaceAll(/\s+/g, " ")
    .slice(0, 120)
    .trim();
  return `${stem || "MultiChat report"}.md`;
}

function utf8Chunks(value: string, maxBytes: number): string[] {
  if (!value) return [""];
  const chunks: string[] = [];
  let remaining = value;
  while (remaining) {
    const chunk = utf8Length(remaining) <= maxBytes
      ? remaining
      : truncateUtf8(remaining, maxBytes);
    if (!chunk) throw new Error("save-chunk-boundary");
    chunks.push(chunk);
    remaining = remaining.slice(chunk.length);
  }
  return chunks;
}

function reportHeader(
  title: string,
  createdAt: number,
  updatedAt: number,
): string[] {
  return [
    `# ${safeHeading(title)}`,
    "",
    `- Created: ${new Date(createdAt).toISOString()}`,
    `- Updated: ${new Date(updatedAt).toISOString()}`,
    "",
  ];
}

function section(lines: string[], title: string, content: string): void {
  lines.push(`## ${safeHeading(title)}`, sanitizeMarkdown(content), "");
}

function appendReasoning(
  lines: string[],
  version: SummaryVersion,
  includeReasoning: boolean,
): void {
  if (includeReasoning && version.reasoning) {
    lines.push("### Reasoning", sanitizeMarkdown(version.reasoning), "");
  }
}

function finishReport(lines: string[]): string {
  return `${lines.join("\n").trimEnd()}\n`;
}

function currentCompletedVersion(
  message: SummaryMessage,
): SummaryVersion | undefined {
  const versions = message.versions ?? [];
  const selected = message.currentVersionId
    ? versions.find(({ id }) => id === message.currentVersionId)
    : [...versions].reverse().find(({ status }) => status === "completed");
  return selected?.status === "completed" ? selected : undefined;
}

function frozenSummarySnapshot(value: string | undefined): FrozenSummarySnapshot {
  if (!value) return { question: "", sources: [] };
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    if (
      parsed.schemaVersion !== 1
      || typeof parsed.question !== "string"
      || !Array.isArray(parsed.sources)
    ) {
      return { question: value, sources: [] };
    }
    const sources = parsed.sources.flatMap((candidate) => {
      if (!candidate || typeof candidate !== "object") return [];
      const source = candidate as Record<string, unknown>;
      if (
        typeof source.providerId !== "string"
        || !PROVIDER_IDS.includes(source.providerId as ProviderId)
        || typeof source.content !== "string"
      ) {
        return [];
      }
      const providerId = source.providerId as ProviderId;
      return [{
        providerId,
        providerName: providerById(providerId).name,
        content: source.content,
      }];
    });
    return { question: parsed.question, sources };
  } catch {
    return { question: value, sources: [] };
  }
}

function safeHeading(value: string): string {
  return sanitizeMarkdown(value).replaceAll(/[\r\n]+/g, " ").trim() || "Untitled";
}

function sanitizeMarkdown(value: string): string {
  return value
    .replaceAll(
      /\b(?:api[_-]?key|authorization|cookie|access[_-]?token|refresh[_-]?token)\b\s*[:=]\s*["']?[^\s"'`]+/giu,
      "[credential omitted]",
    )
    .replaceAll(
      /(?:\/(?:Users|home|private|tmp|var|Volumes)\/[^\s)\]}>\"'`]+|[A-Za-z]:\\[^\s)\]}>\"'`]+)/g,
      "[local path omitted]",
    )
    .replaceAll(/https?:\/\/[^\s<>()]+/giu, (raw) => {
      const trailing = /[.,;:!?]+$/.exec(raw)?.[0] ?? "";
      const candidate = trailing ? raw.slice(0, -trailing.length) : raw;
      try {
        const url = new URL(candidate);
        return `${url.origin}${url.pathname}${trailing}`;
      } catch {
        return "[URL omitted]";
      }
    });
}
