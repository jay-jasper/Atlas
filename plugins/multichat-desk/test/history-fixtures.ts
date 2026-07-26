import type {
  StorageListOptions,
  StorageListPage,
} from "@atlas/api";
import type { SummarySession } from "../src/summaries/models.js";

export class MemoryHistoryStorage {
  readonly values = new Map<string, unknown>();
  readonly writes: string[] = [];
  readonly removes: string[] = [];
  readonly oversizedKeys = new Set<string>();
  private failIndexes = false;

  failIndexWrites(): void {
    this.failIndexes = true;
  }

  stopFailing(): void {
    this.failIndexes = false;
  }

  async getItem<T>(key: string): Promise<T | undefined> {
    return this.values.get(key) as T | undefined;
  }

  async setItem(key: string, value: unknown): Promise<void> {
    this.writes.push(key);
    if (this.failIndexes && key.startsWith("history:index:")) {
      throw new Error("index-write");
    }
    this.values.set(key, structuredClone(value));
  }

  async removeItem(key: string): Promise<void> {
    this.removes.push(key);
    this.values.delete(key);
  }

  async listItems<T = unknown>(
    options: StorageListOptions,
  ): Promise<StorageListPage<T>> {
    const keys = [...this.values.keys()]
      .filter((key) => key.startsWith(options.prefix))
      .sort();
    const offset = Number(options.cursor ?? "0");
    const limit = options.limit ?? 25;
    const selected = keys.slice(offset, offset + limit);
    const next = offset + selected.length;
    return {
      items: selected.map((key) => ({
        key,
        value: options.includeValues && !this.oversizedKeys.has(key)
          ? structuredClone(this.values.get(key)) as T
          : undefined,
        oversized: this.oversizedKeys.has(key),
      })),
      nextCursor: next < keys.length ? String(next) : undefined,
    };
  }
}

export function summaryFixture(
  overrides: Partial<SummarySession> = {},
): SummarySession {
  return {
    schemaVersion: 1,
    id: "summary-1",
    sourceConversationId: "conversation-source",
    sourceTurnId: "turn-source",
    title: "Summary title",
    roleId: "comprehensive-best",
    providerIds: ["chatgpt", "claude"],
    createdAt: 100,
    updatedAt: 120,
    contextRounds: 5,
    messages: [
      {
        id: "message-user-1",
        role: "user",
        createdAt: 100,
        content: "Original question",
      },
      {
        id: "message-assistant-1",
        role: "assistant",
        createdAt: 110,
        versions: [
          {
            id: "version-1",
            createdAt: 110,
            engineKind: "byok",
            engineName: "OpenAI",
            content: "Completed synthesis",
            reasoning: "Checked all sources",
            status: "completed",
          },
        ],
        currentVersionId: "version-1",
      },
    ],
    ...overrides,
  };
}
