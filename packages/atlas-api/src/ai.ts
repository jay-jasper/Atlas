import { AtlasApiError } from "./errors.js";
import { host } from "./host.js";

const MAX_SYSTEM_BYTES = 64 * 1024;
const MAX_MESSAGE_BYTES = 128 * 1024;
const MAX_START_BYTES = 192 * 1024;
const MAX_MESSAGES = 64;

export interface AIStatus {
  configured: boolean;
  engineKind?: "cli" | "byok";
  engineName?: string;
  reasoningAvailable: boolean;
  recovery?: string;
}

export interface AIMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AIStartRequest {
  systemPrompt: string;
  messages: readonly AIMessage[];
}

export interface AIJobStart {
  jobId: string;
  cursor: number;
  engineKind: "cli" | "byok";
  engineName: string;
}

export type AIStreamEvent =
  | { sequence: number; kind: "content"; text: string }
  | { sequence: number; kind: "reasoning"; text: string };

export interface AIJobTerminal {
  state: "completed" | "cancelled" | "failed";
  errorCode?: string;
  message?: string;
}

export interface AIJobBatch {
  jobId: string;
  cursor: number;
  events: readonly AIStreamEvent[];
  terminal?: AIJobTerminal;
}

function utf8Length(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit < 0x80) bytes += 1;
    else if (codeUnit < 0x800) bytes += 2;
    else if (
      codeUnit >= 0xd800
      && codeUnit <= 0xdbff
      && index + 1 < value.length
      && value.charCodeAt(index + 1) >= 0xdc00
      && value.charCodeAt(index + 1) <= 0xdfff
    ) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

function invalid(message: string): never {
  throw new AtlasApiError("invalid-argument", message);
}

function validateJob(jobId: string, cursor?: number): void {
  if (typeof jobId !== "string" || !jobId.trim()) invalid("jobId is required");
  if (cursor !== undefined && (!Number.isInteger(cursor) || cursor < 0)) {
    invalid("cursor must be a nonnegative integer");
  }
}

function startPayload(request: AIStartRequest) {
  if (typeof request.systemPrompt !== "string") invalid("systemPrompt must be a string");
  if (utf8Length(request.systemPrompt) > MAX_SYSTEM_BYTES) {
    invalid("systemPrompt is too large");
  }
  if (!Array.isArray(request.messages) || request.messages.length < 1 || request.messages.length > MAX_MESSAGES) {
    invalid("messages must contain 1 through 64 items");
  }
  const messages = request.messages.map((message) => {
    if (message.role !== "user" && message.role !== "assistant") {
      invalid("message role must be user or assistant");
    }
    if (typeof message.content !== "string" || utf8Length(message.content) > MAX_MESSAGE_BYTES) {
      invalid("message content is too large");
    }
    return { role: message.role, content: message.content };
  });
  const payload = { action: "start" as const, systemPrompt: request.systemPrompt, messages };
  if (utf8Length(JSON.stringify(payload)) > MAX_START_BYTES) {
    invalid("start request is too large");
  }
  return payload;
}

export const ai = {
  status(): Promise<AIStatus> {
    return host.request<AIStatus>("ai.generate", { action: "status" });
  },
  async start(request: AIStartRequest): Promise<AIJobStart> {
    return host.request<AIJobStart>("ai.generate", startPayload(request));
  },
  async next(jobId: string, cursor: number): Promise<AIJobBatch> {
    validateJob(jobId, cursor);
    return host.request<AIJobBatch>("ai.generate", { action: "next", jobId, cursor });
  },
  async cancel(jobId: string): Promise<void> {
    validateJob(jobId);
    return host.request<void>("ai.generate", { action: "cancel", jobId });
  },
};
