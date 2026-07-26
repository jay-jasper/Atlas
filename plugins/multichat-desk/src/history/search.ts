import { providerById } from "../providers/catalog.js";
import { summaryRoleById } from "../summaries/roles.js";
import type { SummarySession } from "../summaries/models.js";
import type {
  ConversationRecord,
  ConversationTurn,
  HistoryIndexItem,
  HistoryPage,
} from "./models.js";

export interface HistorySearchToken {
  isCurrent(): boolean;
}

export interface HistorySearchSource {
  allIndexItems(): Promise<HistoryIndexItem[]>;
  getConversation(id: string): Promise<ConversationRecord>;
  getTurn(id: string): Promise<ConversationTurn>;
  getSummary(id: string): Promise<SummarySession>;
}

export async function searchHistory(
  source: HistorySearchSource,
  query: string,
  token: HistorySearchToken,
  cursor?: string,
  limit = 25,
): Promise<HistoryPage> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) {
    throw new Error("history-search-limit");
  }
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized || !token.isCurrent()) return { items: [] };
  const indexed = deduplicate(await source.allIndexItems());
  if (!token.isCurrent()) return { items: [] };

  const matches: HistoryIndexItem[] = [];
  for (const item of indexed) {
    if (!token.isCurrent()) return { items: [] };
    try {
      const text = item.kind === "conversation"
        ? await conversationText(source, item.id, token)
        : await summaryText(source, item.id, token);
      if (!token.isCurrent()) return { items: [] };
      if (
        item.title.toLocaleLowerCase().includes(normalized)
        || text.toLocaleLowerCase().includes(normalized)
      ) {
        matches.push(item);
      }
    } catch {
      if (!token.isCurrent()) return { items: [] };
    }
  }
  matches.sort((left, right) => (
    right.updatedAt - left.updatedAt
    || right.createdAt - left.createdAt
    || right.id.localeCompare(left.id)
  ));
  const offset = decodeCursor(cursor);
  const items = matches.slice(offset, offset + limit);
  const nextOffset = offset + items.length;
  return {
    items,
    nextCursor: nextOffset < matches.length
      ? `search-${nextOffset.toString(36)}`
      : undefined,
  };
}

async function conversationText(
  source: HistorySearchSource,
  id: string,
  token: HistorySearchToken,
): Promise<string> {
  const conversation = await source.getConversation(id);
  const values = [
    conversation.title,
    ...conversation.providerIds.map((providerId) => providerById(providerId).name),
  ];
  for (const reference of conversation.turns) {
    if (!token.isCurrent()) return "";
    const turn = await source.getTurn(reference.id);
    values.push(turn.prompt);
    for (const response of turn.responses) {
      values.push(providerById(response.providerId).name);
      if (response.content) values.push(response.content);
    }
  }
  return values.join("\n");
}

async function summaryText(
  source: HistorySearchSource,
  id: string,
  token: HistorySearchToken,
): Promise<string> {
  const summary = await source.getSummary(id);
  if (!token.isCurrent()) return "";
  const values = [
    summary.title,
    summaryRoleById(summary.roleId).name,
    ...summary.providerIds.map((providerId) => providerById(providerId).name),
  ];
  for (const message of summary.messages) {
    if (message.role === "user" && message.content) values.push(message.content);
    for (const version of message.versions ?? []) {
      if (version.status === "completed") {
        values.push(version.content, version.reasoning);
      }
    }
  }
  return values.join("\n");
}

function deduplicate(items: readonly HistoryIndexItem[]): HistoryIndexItem[] {
  const result = new Map<string, HistoryIndexItem>();
  for (const item of items) {
    const key = `${item.kind}:${item.id}`;
    const current = result.get(key);
    if (!current || item.updatedAt > current.updatedAt) result.set(key, item);
  }
  return [...result.values()];
}

function decodeCursor(cursor?: string): number {
  if (cursor === undefined) return 0;
  const match = /^search-([0-9a-z]+)$/.exec(cursor);
  if (!match) throw new Error("history-search-cursor");
  const value = Number.parseInt(match[1], 36);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error("history-search-cursor");
  }
  return value;
}
