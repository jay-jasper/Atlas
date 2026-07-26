import { describe, expect, it } from "vitest";
import {
  HistoryRepository,
  type WorkspaceHistoryState,
} from "../src/history/repository.js";
import { MemoryHistoryStorage, summaryFixture } from "./history-fixtures.js";

describe("history repository", () => {
  it("records one turn per transaction token and updates partial results", async () => {
    const repository = repositoryFixture();
    await repository.recordWorkspaceState(workspaceResult({
      token: "txn-1",
      phase: "partial",
      prompt: "question",
      panes: [
        collectedPane("chatgpt", "answer-a"),
        failedPane("claude", "collection-timeout"),
      ],
    }));
    await repository.recordWorkspaceState(workspaceResult({
      token: "txn-1",
      phase: "completed",
      prompt: "question",
      panes: [
        collectedPane("chatgpt", "answer-a"),
        collectedPane("claude", "answer-b"),
      ],
    }));

    const record = await repository.getConversation(repository.currentConversationId!);
    expect(record.turns).toHaveLength(1);
    const turn = await repository.getTurn(record.turns[0].id);
    expect(turn.responses.map(({ status }) => status)).toEqual([
      "collected",
      "collected",
    ]);
  });

  it("writes content before index and repairs an orphan", async () => {
    const storage = new MemoryHistoryStorage();
    storage.failIndexWrites();
    const repository = new HistoryRepository(storage, deterministicOptions());

    await expect(repository.saveSummary(summaryFixture())).rejects.toThrow("index-write");
    expect(storage.writes.indexOf("history:summary-version:version-1"))
      .toBeLessThan(storage.writes.findIndex((key) => key.startsWith("history:index:")));
    expect(storage.writes).toContain("history:summary:summary-1");
    expect(storage.writes.at(-1)).toMatch(/^history:index:summary:/);

    storage.stopFailing();
    await repository.repair();

    expect((await repository.page("summary", undefined, 25)).items).toHaveLength(1);
    const indexKey = [...storage.values.keys()].find(
      (key) => key.startsWith("history:index:summary:"),
    )!;
    storage.oversizedKeys.add(indexKey);
    expect((await repository.page("summary", undefined, 25)).items).toHaveLength(1);
    expect((await repository.getSummary("summary-1")).messages[1].versions)
      .toHaveLength(1);
  });

  it("creates a new conversation when the provider set changes", async () => {
    const repository = repositoryFixture();
    await repository.recordWorkspaceState(workspaceResult({
      token: "txn-1",
      panes: [collectedPane("chatgpt", "one")],
    }));
    const first = repository.currentConversationId;
    await repository.recordWorkspaceState(workspaceResult({
      token: "txn-2",
      panes: [collectedPane("claude", "two")],
    }));

    expect(repository.currentConversationId).not.toBe(first);
    expect((await repository.page("conversation", undefined, 25)).items).toHaveLength(2);
  });

  it("stores bounded task assignments without inventing failed answers", async () => {
    const repository = repositoryFixture();
    await repository.recordWorkspaceState(workspaceResult({
      token: "txn-task",
      prompt: "Compare products",
      panes: [
        collectedPane("chatgpt", "answer-a"),
        failedPane("claude", "collection-timeout"),
      ],
      product: {
        schemaVersion: 1,
        productMode: "task-assignment",
        goal: "Compare products",
        assignments: [
          {
            providerId: "chatgpt",
            subtask: "Research product A",
            status: "collected",
            answer: "answer-a",
          },
          {
            providerId: "claude",
            subtask: "Research product B",
            status: "failed",
            errorCode: "collection-timeout",
          },
        ],
      },
    }));

    const conversation = await repository.getConversation(repository.currentConversationId!);
    const turn = await repository.getTurn(conversation.turns[0].id);
    expect(turn.product).toEqual({
      schemaVersion: 1,
      productMode: "task-assignment",
      goal: "Compare products",
      assignments: [
        {
          providerId: "chatgpt",
          subtask: "Research product A",
          status: "collected",
          answer: "answer-a",
          errorCode: undefined,
        },
        {
          providerId: "claude",
          subtask: "Research product B",
          status: "failed",
          answer: undefined,
          errorCode: "collection-timeout",
        },
      ],
    });

    await repository.recordWorkspaceState(workspaceResult({ token: "txn-legacy" }));
    const legacy = await repository.getTurn("txn-legacy");
    expect(legacy.product).toBeUndefined();
  });

  it("stores debate sides, real speeches, and safe final URLs", async () => {
    const repository = repositoryFixture();
    await repository.recordWorkspaceState(workspaceResult({
      token: "txn-debate",
      prompt: "AI should be regulated",
      panes: [
        collectedPane("chatgpt", "affirmative"),
        collectedPane("claude", "negative"),
      ],
      product: {
        schemaVersion: 1,
        productMode: "debate",
        topic: "AI should be regulated",
        totalRounds: 1,
        status: "finished",
        sides: [
          {
            side: "affirmative",
            providerId: "chatgpt",
            finalUrl: "https://chatgpt.com/c/one",
          },
          {
            side: "negative",
            providerId: "claude",
            finalUrl: "https://claude.ai/chat/two",
          },
        ],
        speeches: [
          {
            round: 0,
            side: "affirmative",
            providerId: "chatgpt",
            speech: "affirmative",
            collectedAt: 1,
          },
          {
            round: 0,
            side: "negative",
            providerId: "claude",
            speech: "negative",
            collectedAt: 2,
          },
        ],
      },
    }));

    const turn = await repository.getTurn("txn-debate");
    expect(turn.product).toMatchObject({
      productMode: "debate",
      status: "finished",
      sides: [
        { side: "affirmative", finalUrl: "https://chatgpt.com/c/one" },
        { side: "negative", finalUrl: "https://claude.ai/chat/two" },
      ],
      speeches: [
        { speech: "affirmative" },
        { speech: "negative" },
      ],
    });
  });

  it("quarantines malformed records and excludes them from repair", async () => {
    const storage = new MemoryHistoryStorage();
    storage.values.set("history:conversation:broken", {
      schemaVersion: 7,
      id: "../broken",
    });
    const repository = new HistoryRepository(storage, deterministicOptions());

    await repository.repair();

    expect((await repository.page("conversation", undefined, 25)).items).toEqual([]);
    expect([...storage.values.keys()].some(
      (key) => key.startsWith("history:quarantine:"),
    )).toBe(true);
    expect(storage.values.has("history:conversation:broken")).toBe(false);
  });
});

function repositoryFixture(): HistoryRepository {
  return new HistoryRepository(new MemoryHistoryStorage(), deterministicOptions());
}

function deterministicOptions() {
  let id = 0;
  let now = 1_000;
  return {
    createId: () => `conversation-${++id}`,
    now: () => ++now,
    enforceLimits: false,
  };
}

function workspaceResult(
  overrides: Partial<WorkspaceHistoryState> = {},
): WorkspaceHistoryState {
  return {
    token: "txn-1",
    phase: "completed",
    prompt: "question",
    panes: [collectedPane("chatgpt", "answer")],
    ...overrides,
  };
}

function collectedPane(providerId: "chatgpt" | "claude", content: string) {
  return { providerId, status: "collected" as const, content };
}

function failedPane(providerId: "chatgpt" | "claude", errorCode: string) {
  return { providerId, status: "failed" as const, errorCode };
}
