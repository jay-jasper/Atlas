import { describe, expect, it } from "vitest";
import type {
  ConversationRecord,
  ConversationTurn,
  HistoryIndexItem,
} from "../src/history/models.js";
import {
  searchHistory,
  type HistorySearchSource,
  type HistorySearchToken,
} from "../src/history/search.js";
import type { SummarySession } from "../src/summaries/models.js";
import { summaryFixture } from "./history-fixtures.js";

describe("history search", () => {
  it("matches full content, deduplicates, orders newest first, and pages 25", async () => {
    const items = Array.from({ length: 30 }, (_, index) => indexItem(index));
    const source = new FakeSearchSource(items);

    const first = await searchHistory(source, "needle", currentToken(), undefined, 25);
    const second = await searchHistory(
      source,
      "needle",
      currentToken(),
      first.nextCursor,
      25,
    );

    expect(first.items).toHaveLength(25);
    expect(second.items).toHaveLength(5);
    expect(new Set([...first.items, ...second.items].map(({ id }) => id)).size).toBe(30);
    expect(first.items[0].updatedAt).toBeGreaterThan(first.items.at(-1)!.updatedAt);
    expect(source.loadedConversationIds).toContain("record-0");
    expect(source.loadedSummaryIds).toContain("record-1");
  });

  it("discards results when a newer search replaces the token", async () => {
    let fresh = true;
    const token: HistorySearchToken = { isCurrent: () => fresh };
    const source = new FakeSearchSource([indexItem(0)], () => {
      fresh = false;
    });

    const result = await searchHistory(source, "needle", token);

    expect(result.items).toEqual([]);
    expect(result.nextCursor).toBeUndefined();
  });
});

function currentToken(): HistorySearchToken {
  return { isCurrent: () => true };
}

function indexItem(index: number): HistoryIndexItem {
  return {
    id: `record-${index}`,
    kind: index % 2 === 0 ? "conversation" : "summary",
    title: `Record ${index}`,
    createdAt: index,
    updatedAt: 1_000 - index,
    byteEstimate: 100,
  };
}

class FakeSearchSource implements HistorySearchSource {
  readonly loadedConversationIds: string[] = [];
  readonly loadedSummaryIds: string[] = [];

  constructor(
    private readonly items: HistoryIndexItem[],
    private readonly afterIndex?: () => void,
  ) {}

  async allIndexItems(): Promise<HistoryIndexItem[]> {
    this.afterIndex?.();
    return [...this.items, this.items[0]];
  }

  async getConversation(id: string): Promise<ConversationRecord> {
    this.loadedConversationIds.push(id);
    return {
      schemaVersion: 1,
      id,
      title: `Conversation ${id}`,
      providerIds: ["chatgpt"],
      createdAt: 1,
      updatedAt: 2,
      turns: [{ id: `turn-${id}`, startedAt: 1, completedAt: 2 }],
    };
  }

  async getTurn(id: string): Promise<ConversationTurn> {
    return {
      schemaVersion: 1,
      id,
      conversationId: id.replace(/^turn-/, ""),
      prompt: "Needle original prompt",
      startedAt: 1,
      completedAt: 2,
      responses: [{
        providerId: "chatgpt",
        status: "collected",
        content: "Needle collected answer",
      }],
    };
  }

  async getSummary(id: string): Promise<SummarySession> {
    this.loadedSummaryIds.push(id);
    return summaryFixture({
      id,
      title: `Summary ${id}`,
      roleId: "fact-checker",
      messages: [
        {
          id: `message-${id}`,
          role: "assistant",
          createdAt: 1,
          versions: [{
            id: `version-${id}`,
            createdAt: 1,
            engineKind: "cli",
            engineName: "Codex CLI",
            content: "Needle completed summary",
            reasoning: "Needle reasoning",
            status: "completed",
          }],
          currentVersionId: `version-${id}`,
        },
      ],
    });
  }
}
