import type { AIStartRequest } from "@atlas/api";
import type { ProviderId } from "../providers/schema.js";
import type { SummaryRole } from "./roles.js";

export interface SummarySource {
  readonly providerId: ProviderId;
  readonly providerName: string;
  readonly content: string;
}

export interface SummaryContextRound {
  readonly id: string;
  readonly user: string;
  readonly assistant: string;
}

export interface SummaryContextInput {
  readonly role: SummaryRole;
  readonly question: string;
  readonly sources: readonly SummarySource[];
  readonly requirement: string;
  readonly rounds: readonly SummaryContextRound[];
  readonly initialAssistantMessage?: string;
  readonly currentUserMessage?: string;
  readonly contextRounds?: number;
  readonly maxBytes: number;
}

export interface SummaryContextResult {
  readonly request: AIStartRequest;
  readonly truncatedProviderIds: ProviderId[];
  readonly includedRoundIds: string[];
  readonly currentUserIncluded: boolean;
}

const TRUNCATION_MARKER = "[内容因 Atlas 请求上限被截断]";

export function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function truncateUtf8(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (utf8Length(value) <= maxBytes) return value;
  let lower = 0;
  let upper = value.length;
  while (lower < upper) {
    const middle = Math.ceil((lower + upper) / 2);
    const candidate = safePrefix(value, middle);
    if (utf8Length(candidate) <= maxBytes) lower = middle;
    else upper = middle - 1;
  }
  return safePrefix(value, lower);
}

export function buildSummaryContext(
  input: SummaryContextInput,
): SummaryContextResult {
  if (
    !Number.isInteger(input.maxBytes)
    || input.maxBytes < 1
    || input.sources.length < 1
    || input.sources.some((source) => !source.providerName.trim())
  ) {
    throw new Error("summary-context-input");
  }
  const requestedRounds = Math.min(
    20,
    Math.max(0, input.contextRounds ?? input.rounds.length),
  );
  let rounds = [...input.rounds.slice(-requestedRounds)];
  const currentUserIncluded = input.currentUserMessage !== undefined;
  let sourceCap = Number.POSITIVE_INFINITY;

  let request = createRequest(input, rounds, sourceCap);
  while (rounds.length > 0 && !requestFits(request, input.maxBytes)) {
    rounds = rounds.slice(1);
    request = createRequest(input, rounds, sourceCap);
  }

  if (!requestFits(request, input.maxBytes)) {
    let lower = 0;
    let upper = Math.max(...input.sources.map((source) => utf8Length(source.content)));
    const minimal = createRequest(input, rounds, 0);
    if (!requestFits(minimal, input.maxBytes)) {
      throw new Error("summary-context-too-large");
    }
    while (lower < upper) {
      const middle = Math.ceil((lower + upper) / 2);
      const candidate = createRequest(input, rounds, middle);
      if (requestFits(candidate, input.maxBytes)) lower = middle;
      else upper = middle - 1;
    }
    sourceCap = lower;
    request = createRequest(input, rounds, sourceCap);
  }

  return {
    request,
    truncatedProviderIds: input.sources
      .filter((source) => utf8Length(source.content) > sourceCap)
      .map((source) => source.providerId),
    includedRoundIds: rounds.map((round) => round.id),
    currentUserIncluded,
  };
}

function createRequest(
  input: SummaryContextInput,
  rounds: readonly SummaryContextRound[],
  sourceCap: number,
): AIStartRequest {
  const sourceBlocks = input.sources.map((source) => {
    const fullBytes = utf8Length(source.content);
    const content = fullBytes <= sourceCap
      ? source.content
      : `${truncateUtf8(source.content, sourceCap)}\n${TRUNCATION_MARKER}`;
    return [
      `<model_output provider_id="${source.providerId}" provider_name="${source.providerName}">`,
      content,
      "</model_output>",
    ].join("\n");
  });
  const requirement = input.requirement.trim()
    ? `\n\n<user_requirement>\n${input.requirement}\n</user_requirement>`
    : "";
  const base = [
    `<original_question>\n${input.question}\n</original_question>`,
    `<context>\n${sourceBlocks.join("\n\n")}\n</context>${requirement}`,
  ].join("\n\n");
  const messages: Array<{ role: "user" | "assistant"; content: string }> = [
    { role: "user", content: base },
    ...(input.initialAssistantMessage === undefined
      ? []
      : [{ role: "assistant" as const, content: input.initialAssistantMessage }]),
    ...rounds.flatMap((round) => [
      { role: "user" as const, content: round.user },
      { role: "assistant" as const, content: round.assistant },
    ]),
  ];
  if (input.currentUserMessage !== undefined) {
    messages.push({ role: "user", content: input.currentUserMessage });
  }
  return {
    systemPrompt: input.role.systemPrompt,
    messages,
  };
}

function requestBytes(request: AIStartRequest): number {
  return utf8Length(JSON.stringify({
    action: "start",
    systemPrompt: request.systemPrompt,
    messages: request.messages,
  }));
}

function requestFits(request: AIStartRequest, maxBytes: number): boolean {
  return requestBytes(request) <= maxBytes
    && request.messages.every((message) => utf8Length(message.content) <= 128 * 1_024);
}

function safePrefix(value: string, utf16Length: number): string {
  let length = Math.max(0, Math.min(value.length, utf16Length));
  if (
    length > 0
    && length < value.length
    && value.charCodeAt(length - 1) >= 0xd800
    && value.charCodeAt(length - 1) <= 0xdbff
  ) {
    length -= 1;
  }
  return value.slice(0, length);
}
