import React from "react";
import { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAtlasRoot,
  type UiNode,
  type UiSink,
} from "@atlas/react-renderer";
import type { SaveHandle, SaveResult, SaveStart } from "@atlas/api";
import type {
  ConversationRecord,
  ConversationTurn,
  HistoryIndexItem,
  HistoryKind,
  HistoryPage,
} from "../src/history/models.js";
import type { SummarySession } from "../src/summaries/models.js";
import {
  HistoryView,
  type HistoryViewRepository,
} from "../src/ui/HistoryView.js";
import type { MarkdownSaveHost } from "../src/history/export.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.useRealTimers();
});

describe("HistoryView", () => {
  it("pages 25 conversations, loads more, and switches tabs", async () => {
    const repository = new FakeHistoryRepository(30, 2);
    const fixture = await renderHistory(repository);

    expect(fixture.nodes("list-item")).toHaveLength(25);
    expect(fixture.find("history-load-more")).toBeDefined();
    fixture.dispatch("history-load-more");
    await fixture.flush();
    expect(fixture.nodes("list-item")).toHaveLength(30);

    fixture.dispatch("history-tab-summary");
    await fixture.flush();
    expect(fixture.nodes("list-item")).toHaveLength(2);
    expect(fixture.node("history-tab-label").value).toBe("Summaries");
  });

  it("debounces search for 250 ms and discards stale results", async () => {
    vi.useFakeTimers();
    const repository = new FakeHistoryRepository(2, 0);
    repository.holdNextTurnRead();
    const fixture = await renderHistory(repository);

    fixture.search("slow");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(249);
    });
    expect(repository.allIndexCalls).toBe(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(repository.allIndexCalls).toBe(1);

    fixture.search("fast");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    await fixture.flush();
    expect(repository.allIndexCalls).toBe(2);
    expect(fixture.nodes("list-item").every(({ title }) => (
      String(title).toLocaleLowerCase().includes("fast")
    ))).toBe(true);

    repository.releaseTurnRead();
    await fixture.flush();
    expect(fixture.nodes("list-item").every(({ title }) => (
      String(title).toLocaleLowerCase().includes("fast")
    ))).toBe(true);
  });

  it("confirms exact single and bulk delete counts", async () => {
    const repository = new FakeHistoryRepository(4, 0);
    const fixture = await renderHistory(repository);

    fixture.dispatch("history-delete-conversation-1");
    expect(fixture.node("history-delete-confirmation").value).toBe("Delete 1 record?");
    fixture.dispatch("history-delete-cancel");
    fixture.dispatch("history-select-conversation-1");
    fixture.dispatch("history-select-conversation-2");
    fixture.dispatch("history-delete-selected");
    expect(fixture.node("history-delete-confirmation").value).toBe("Delete 2 records?");

    fixture.dispatch("history-delete-confirm");
    await fixture.flush();
    expect(repository.deleted).toEqual([
      ["conversation", "conversation-1"],
      ["conversation", "conversation-2"],
    ]);
    expect(fixture.nodes("list-item")).toHaveLength(2);
  });

  it("returns to the list when deleting an open record", async () => {
    const repository = new FakeHistoryRepository(1, 0);
    const fixture = await renderHistory(repository);

    fixture.dispatch("history-open-conversation-1");
    await fixture.flush();
    expect(fixture.find("history-detail")).toBeDefined();
    fixture.dispatch("history-delete-open");
    fixture.dispatch("history-delete-confirm");
    await fixture.flush();

    expect(fixture.find("history-detail")).toBeUndefined();
    expect(fixture.find("history-list")).toBeDefined();
  });

  it("keeps a source-deleted summary readable", async () => {
    const repository = new FakeHistoryRepository(0, 1);
    repository.sourceDeleted = true;
    const fixture = await renderHistory(repository, "summary");

    fixture.dispatch("history-open-summary-1");
    await fixture.flush();

    expect(fixture.node("history-source-status").value).toBe("Source unavailable");
    expect(fixture.node("history-detail-markdown").markdown).toContain("summary content");
  });

  it("does not show save-panel cancellation as an error", async () => {
    const repository = new FakeHistoryRepository(1, 0);
    const files = new CancelledFiles();
    const fixture = await renderHistory(repository, "conversation", files);

    fixture.dispatch("history-open-conversation-1");
    await fixture.flush();
    fixture.dispatch("history-export");
    await fixture.flush();

    expect(fixture.node("history-export-status").value).toBe("Export cancelled");
    expect(fixture.find("history-export-error")).toBeUndefined();
  });
});

class FakeHistoryRepository implements HistoryViewRepository {
  readonly deleted: Array<[HistoryKind, string]> = [];
  allIndexCalls = 0;
  sourceDeleted = false;
  private heldTurnRead?: Promise<void>;
  private releaseHeldTurnRead?: () => void;
  private readonly items: HistoryIndexItem[];
  private readonly conversations = new Map<string, ConversationRecord>();
  private readonly turns = new Map<string, ConversationTurn>();
  private readonly summaries = new Map<string, SummarySession>();

  constructor(conversationCount: number, summaryCount: number) {
    this.items = [];
    for (let index = 1; index <= conversationCount; index += 1) {
      const id = `conversation-${index}`;
      const turnId = `turn-${index}`;
      const fast = index === 1 ? " fast" : "";
      this.items.push({
        id,
        kind: "conversation",
        title: `Conversation ${index}${fast}`,
        createdAt: index,
        updatedAt: index,
        byteEstimate: 100,
      });
      this.conversations.set(id, {
        schemaVersion: 1,
        id,
        title: `Conversation ${index}${fast}`,
        providerIds: ["chatgpt"],
        createdAt: index,
        updatedAt: index,
        turns: [{ id: turnId, startedAt: index }],
      });
      this.turns.set(turnId, {
        schemaVersion: 1,
        id: turnId,
        conversationId: id,
        prompt: index === 2 ? "slow result" : `prompt ${index}`,
        startedAt: index,
        responses: [{
          providerId: "chatgpt",
          status: "collected",
          content: `answer ${index}`,
        }],
      });
    }
    for (let index = 1; index <= summaryCount; index += 1) {
      const id = `summary-${index}`;
      this.items.push({
        id,
        kind: "summary",
        title: `Summary ${index}`,
        createdAt: 100 + index,
        updatedAt: 100 + index,
        byteEstimate: 100,
      });
      this.summaries.set(id, summaryFixture(id));
    }
  }

  async page(kind: HistoryKind, cursor?: string, limit = 25): Promise<HistoryPage> {
    const offset = Number(cursor ?? "0");
    const values = this.items
      .filter((item) => item.kind === kind)
      .sort((left, right) => right.updatedAt - left.updatedAt);
    const items = values.slice(offset, offset + limit);
    const next = offset + items.length;
    return { items, nextCursor: next < values.length ? String(next) : undefined };
  }

  async allIndexItems(): Promise<HistoryIndexItem[]> {
    this.allIndexCalls += 1;
    return [...this.items];
  }

  async getConversation(id: string): Promise<ConversationRecord> {
    if (this.sourceDeleted && id === "conversation-source") {
      throw new Error("history-conversation-not-found");
    }
    const value = this.conversations.get(id);
    if (!value) throw new Error("history-conversation-not-found");
    return value;
  }

  async openConversation(id: string): Promise<ConversationRecord> {
    return this.getConversation(id);
  }

  async getTurn(id: string): Promise<ConversationTurn> {
    const held = this.heldTurnRead;
    if (held) {
      this.heldTurnRead = undefined;
      await held;
    }
    const value = this.turns.get(id);
    if (!value) throw new Error("history-turn-not-found");
    return value;
  }

  async getSummary(id: string): Promise<SummarySession> {
    const value = this.summaries.get(id);
    if (!value) throw new Error("history-summary-not-found");
    return value;
  }

  async delete(kind: HistoryKind, id: string): Promise<void> {
    this.deleted.push([kind, id]);
    const index = this.items.findIndex((item) => item.kind === kind && item.id === id);
    if (index >= 0) this.items.splice(index, 1);
  }

  holdNextTurnRead(): void {
    this.heldTurnRead = new Promise((resolve) => {
      this.releaseHeldTurnRead = resolve;
    });
  }

  releaseTurnRead(): void {
    this.releaseHeldTurnRead?.();
    this.releaseHeldTurnRead = undefined;
  }
}

class CancelledFiles implements MarkdownSaveHost {
  async beginSave(_request: SaveStart): Promise<SaveHandle | undefined> {
    return undefined;
  }
  async appendSave(): Promise<void> {}
  async finishSave(): Promise<SaveResult> {
    return { fileName: "unused.md" };
  }
  async cancelSave(): Promise<void> {}
}

async function renderHistory(
  repository: FakeHistoryRepository,
  initialTab: HistoryKind = "conversation",
  files?: MarkdownSaveHost,
) {
  const root = createAtlasRoot(new NoopSink());
  const view = (
    <HistoryView
      repository={repository}
      initialTab={initialTab}
      files={files}
    />
  );
  root.render(view);
  const flush = async () => {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    root.render(view);
  };
  await flush();
  return {
    node: (id: string) => node(root.snapshot(), id),
    find: (id: string) => allNodes(root.snapshot()).find((candidate) => candidate.id === id),
    nodes: (kind: UiNode["kind"]) => allNodes(root.snapshot())
      .filter((candidate) => candidate.kind === kind),
    dispatch: (id: string) => root.dispatch({
      kind: "action-invoked",
      id,
      action: id,
    }),
    search: (value: string) => root.dispatch({
      kind: "text-changed",
      id: "history-list",
      value,
    }),
    flush,
  };
}

function summaryFixture(id: string): SummarySession {
  return {
    schemaVersion: 1,
    id,
    sourceConversationId: "conversation-source",
    sourceTurnId: "turn-source",
    title: "Summary title",
    roleId: "comprehensive-best",
    providerIds: ["chatgpt"],
    createdAt: 100,
    updatedAt: 120,
    contextRounds: 5,
    messages: [{
      id: `${id}-source`,
      role: "user",
      createdAt: 100,
      content: JSON.stringify({
        schemaVersion: 1,
        question: "Original question",
        sources: [{
          providerId: "chatgpt",
          providerName: "ChatGPT",
          content: "source answer",
        }],
        requirement: "",
      }),
    }, {
      id: `${id}-assistant`,
      role: "assistant",
      createdAt: 110,
      versions: [{
        id: `${id}-version`,
        createdAt: 110,
        engineKind: "byok",
        engineName: "OpenAI",
        content: "summary content",
        reasoning: "",
        status: "completed",
      }],
      currentVersionId: `${id}-version`,
    }],
  };
}

class NoopSink implements UiSink {
  open(): void {}
  patch(): void {}
  close(): void {}
}

function node(root: UiNode | undefined, id: string): UiNode {
  const result = allNodes(root).find((candidate) => candidate.id === id);
  if (!result) throw new Error(`missing node ${id}`);
  return result;
}

function allNodes(root: UiNode | undefined): UiNode[] {
  if (!root) return [];
  return [root, ...(root.children ?? []).flatMap(allNodes)];
}
