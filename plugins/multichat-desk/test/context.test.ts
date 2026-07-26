import { describe, expect, it } from "vitest";
import {
  buildSummaryContext,
  truncateUtf8,
  utf8Length,
  type SummaryContextInput,
} from "../src/summaries/context.js";
import { SUMMARY_ROLES } from "../src/summaries/roles.js";

describe("summary context", () => {
  it("shares source budget fairly and marks every truncation", () => {
    const result = buildSummaryContext({
      role: SUMMARY_ROLES[0],
      question: "question",
      sources: [
        {
          providerId: "chatgpt",
          providerName: "ChatGPT",
          content: "a".repeat(180_000),
        },
        {
          providerId: "claude",
          providerName: "Claude",
          content: "b".repeat(180_000),
        },
      ],
      requirement: "",
      rounds: [],
      currentUserMessage: undefined,
      maxBytes: 192 * 1_024,
    });

    expect(utf8Length(JSON.stringify(result.request))).toBeLessThanOrEqual(192 * 1_024);
    expect(result.truncatedProviderIds).toEqual(["chatgpt", "claude"]);
    expect(result.request.messages[0].content).toContain("内容因 Atlas 请求上限被截断");
    const providerSections = result.request.messages[0].content.split("<model_output").slice(1);
    expect(Math.abs(utf8Length(providerSections[0]) - utf8Length(providerSections[1])))
      .toBeLessThan(64);
  });

  it("redistributes unused source shares", () => {
    const result = buildSummaryContext({
      role: SUMMARY_ROLES[0],
      question: "question",
      sources: [
        { providerId: "chatgpt", providerName: "ChatGPT", content: "short" },
        { providerId: "claude", providerName: "Claude", content: "b".repeat(40_000) },
        { providerId: "gemini", providerName: "Gemini", content: "c".repeat(40_000) },
      ],
      requirement: "",
      rounds: [],
      maxBytes: 20_000,
    });

    expect(result.truncatedProviderIds).toEqual(["claude", "gemini"]);
    expect(result.request.messages[0].content).toContain("short");
  });

  it("drops oldest rounds before truncating sources", () => {
    const result = buildSummaryContext(followUpFixture({
      contextRounds: 2,
      maxBytes: 8_000,
    }));

    expect(result.includedRoundIds).toEqual(["round-2"]);
    expect(result.currentUserIncluded).toBe(true);
    expect(result.truncatedProviderIds).toEqual([]);
    expect(result.request.messages.at(-1)).toEqual({
      role: "user",
      content: "current follow-up",
    });
  });

  it("truncates only at UTF-8 boundaries", () => {
    const value = "你🙂好";
    for (let bytes = 0; bytes <= utf8Length(value); bytes += 1) {
      expect(() => new TextDecoder("utf-8", { fatal: true }).decode(
        new TextEncoder().encode(truncateUtf8(value, bytes)),
      )).not.toThrow();
      expect(utf8Length(truncateUtf8(value, bytes))).toBeLessThanOrEqual(bytes);
    }
  });
});

function followUpFixture(
  overrides: Partial<SummaryContextInput> = {},
): SummaryContextInput {
  return {
    role: SUMMARY_ROLES[0],
    question: "question",
    sources: [
      { providerId: "chatgpt", providerName: "ChatGPT", content: "a".repeat(1_000) },
      { providerId: "claude", providerName: "Claude", content: "b".repeat(1_000) },
    ],
    requirement: "",
    rounds: [
      {
        id: "round-1",
        user: "old-user".repeat(180),
        assistant: "old-assistant".repeat(180),
      },
      {
        id: "round-2",
        user: "new-user".repeat(80),
        assistant: "new-assistant".repeat(80),
      },
    ],
    currentUserMessage: "current follow-up",
    contextRounds: 2,
    maxBytes: 192 * 1_024,
    ...overrides,
  };
}
