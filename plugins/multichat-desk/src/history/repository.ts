import {
  LocalStorage,
  type StorageListOptions,
  type StorageListPage,
} from "@atlas/api";
import { type ProviderId } from "../providers/schema.js";
import {
  parseSummaryMessage,
  parseSummarySession,
  parseSummaryVersion,
  type SummaryMessage,
  type SummarySession,
  type SummaryVersion,
} from "../summaries/models.js";
import {
  enforceRetention,
  type RetentionTarget,
} from "./retention.js";
import {
  isSafeHistoryId,
  parseConversationRecord,
  parseConversationTurn,
  parseHistoryIndexItem,
  type ConversationRecord,
  type ConversationResponse,
  type ConversationTurn,
  type HistoryIndexItem,
  type HistoryKind,
  type HistoryPage,
  type ProductHistoryPayload,
} from "./models.js";

export interface HistoryStorage {
  getItem<T>(key: string): Promise<T | undefined>;
  setItem(key: string, value: unknown): Promise<void>;
  removeItem(key: string): Promise<void>;
  listItems<T = unknown>(
    options: StorageListOptions,
  ): Promise<StorageListPage<T>>;
}

export interface WorkspaceHistoryPane {
  readonly providerId: ProviderId;
  readonly status: "collected" | "failed" | "cancelled";
  readonly content?: string;
  readonly errorCode?: string;
}

export interface WorkspaceHistoryState {
  readonly token: string;
  readonly phase: "partial" | "completed";
  readonly prompt: string;
  readonly panes: readonly WorkspaceHistoryPane[];
  readonly product?: ProductHistoryPayload;
}

export interface HistoryRepositoryOptions {
  readonly now?: () => number;
  readonly createId?: () => string;
  readonly enforceLimits?: boolean;
}

interface StoredSummaryAnchor {
  schemaVersion: 1;
  id: string;
  sourceConversationId: string;
  sourceTurnId: string;
  title: string;
  roleId: SummarySession["roleId"];
  providerIds: ProviderId[];
  createdAt: number;
  updatedAt: number;
  contextRounds: number;
  messageIds: string[];
}

interface StoredSummaryMessage {
  id: string;
  role: SummaryMessage["role"];
  createdAt: number;
  content?: string;
  versionIds?: string[];
  currentVersionId?: string;
}

const INDEX_PAGE_SIZE = 25;
const SOFT_BYTE_LIMIT = 28 * 1_024 * 1_024;

export class HistoryRepository implements RetentionTarget {
  currentConversationId?: string;

  private readonly now: () => number;
  private readonly createId: () => string;
  private readonly enforceLimits: boolean;
  private forceNewConversation = false;

  constructor(
    private readonly storage: HistoryStorage = LocalStorage,
    options: HistoryRepositoryOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.createId = options.createId ?? (() => crypto.randomUUID());
    this.enforceLimits = options.enforceLimits ?? true;
  }

  startNewConversation(): void {
    this.forceNewConversation = true;
    this.currentConversationId = undefined;
  }

  async openConversation(id: string): Promise<ConversationRecord> {
    const conversation = await this.getConversation(id);
    this.currentConversationId = id;
    this.forceNewConversation = false;
    return conversation;
  }

  async recordWorkspaceState(state: WorkspaceHistoryState): Promise<void> {
    if (
      !isSafeHistoryId(state.token)
      || !state.prompt.trim()
      || state.panes.length < 1
      || state.panes.length > 13
    ) {
      throw new Error("history-workspace-state");
    }
    const providerIds = state.panes.map(({ providerId }) => providerId);
    if (new Set(providerIds).size !== providerIds.length) {
      throw new Error("history-workspace-state");
    }
    let conversation = await this.currentConversation(providerIds);
    const timestamp = this.now();
    if (!conversation) {
      const id = this.createId();
      if (!isSafeHistoryId(id)) throw new Error("history-id");
      conversation = {
        schemaVersion: 1,
        id,
        title: titleFrom(state.prompt),
        providerIds: [...providerIds],
        createdAt: timestamp,
        updatedAt: timestamp,
        turns: [],
      };
      this.currentConversationId = id;
      this.forceNewConversation = false;
    }
    const existingRef = conversation.turns.find(({ id }) => id === state.token);
    const turn: ConversationTurn = {
      schemaVersion: 1,
      id: state.token,
      conversationId: conversation.id,
      prompt: state.prompt,
      startedAt: existingRef?.startedAt ?? timestamp,
      completedAt: state.phase === "completed" ? timestamp : undefined,
      responses: state.panes.map((pane): ConversationResponse => ({
        providerId: pane.providerId,
        status: pane.status,
        content: pane.content,
        errorCode: pane.errorCode,
      })),
      product: state.product,
    };
    parseConversationTurn(turn);
    if (estimateBytes(turn) > SOFT_BYTE_LIMIT) {
      throw new Error("history-record-too-large");
    }

    await this.storage.setItem(turnKey(turn.id), turn);
    const turnRef = {
      id: turn.id,
      startedAt: turn.startedAt,
      completedAt: turn.completedAt,
    };
    const turns = existingRef
      ? conversation.turns.map((reference) => (
        reference.id === turn.id ? turnRef : reference
      ))
      : [...conversation.turns, turnRef];
    const updated: ConversationRecord = parseConversationRecord({
      ...conversation,
      updatedAt: timestamp,
      turns,
    });
    await this.storage.setItem(conversationKey(updated.id), updated);
    const item = await this.conversationIndexItem(updated);
    if (item.byteEstimate > SOFT_BYTE_LIMIT) {
      throw new Error("history-record-too-large");
    }
    await this.upsertIndex(item);
    await this.enforceIfNeeded(item, new Set([updated.id]));
  }

  async getConversation(id: string): Promise<ConversationRecord> {
    return this.requiredRecord(
      conversationKey(id),
      parseConversationRecord,
      "history-conversation-not-found",
    );
  }

  async getTurn(id: string): Promise<ConversationTurn> {
    return this.requiredRecord(
      turnKey(id),
      parseConversationTurn,
      "history-turn-not-found",
    );
  }

  async saveSummary(value: SummarySession): Promise<void> {
    const session = parseSummarySession(value);
    const item = summaryIndexItem(session);
    if (item.byteEstimate > SOFT_BYTE_LIMIT) {
      throw new Error("history-record-too-large");
    }
    const previous = await this.readRawAnchor(session.id);
    const previousVersionIds = previous
      ? await this.versionIds(previous.messageIds)
      : [];
    const nextMessageIds = new Set(session.messages.map(({ id }) => id));
    const nextVersionIds = new Set(
      session.messages.flatMap(({ versions }) => versions?.map(({ id }) => id) ?? []),
    );

    for (const message of session.messages) {
      for (const version of message.versions ?? []) {
        await this.storage.setItem(summaryVersionKey(version.id), version);
      }
      await this.storage.setItem(
        summaryMessageKey(message.id),
        storedMessage(message),
      );
    }
    await this.storage.setItem(summaryKey(session.id), storedAnchor(session));
    await this.upsertIndex(item);

    if (previous) {
      for (const id of previous.messageIds) {
        if (!nextMessageIds.has(id)) await this.storage.removeItem(summaryMessageKey(id));
      }
      for (const id of previousVersionIds) {
        if (!nextVersionIds.has(id)) await this.storage.removeItem(summaryVersionKey(id));
      }
    }
    const protectedIds = new Set([session.id]);
    if (this.currentConversationId) protectedIds.add(this.currentConversationId);
    await this.enforceIfNeeded(item, protectedIds);
  }

  async getSummary(id: string): Promise<SummarySession> {
    const session = await this.loadSummary(id, false);
    if (!session) throw new Error("history-summary-not-found");
    return session;
  }

  async page(
    kind: HistoryKind,
    cursor?: string,
    limit = INDEX_PAGE_SIZE,
  ): Promise<HistoryPage> {
    if (!Number.isInteger(limit) || limit < 1 || limit > INDEX_PAGE_SIZE) {
      throw new Error("history-page-limit");
    }
    const offset = decodeCursor(cursor);
    const items = (await this.indexItems(kind)).sort(newestFirst);
    const selected = items.slice(offset, offset + limit);
    const nextOffset = offset + selected.length;
    return {
      items: selected,
      nextCursor: nextOffset < items.length ? encodeCursor(nextOffset) : undefined,
    };
  }

  async allIndexItems(): Promise<HistoryIndexItem[]> {
    return [
      ...await this.indexItems("conversation"),
      ...await this.indexItems("summary"),
    ];
  }

  async delete(kind: HistoryKind, id: string): Promise<void> {
    const index = (await this.indexItems(kind)).filter((item) => item.id !== id);
    await this.writeIndex(kind, index);
    if (kind === "conversation") {
      const conversation = await this.optionalRecord(
        conversationKey(id),
        parseConversationRecord,
      );
      await this.storage.removeItem(conversationKey(id));
      for (const turn of conversation?.turns ?? []) {
        await this.storage.removeItem(turnKey(turn.id));
      }
      if (this.currentConversationId === id) this.currentConversationId = undefined;
      return;
    }
    const anchor = await this.readRawAnchor(id);
    await this.storage.removeItem(summaryKey(id));
    for (const messageId of anchor?.messageIds ?? []) {
      const message = await this.optionalStoredMessage(messageId);
      await this.storage.removeItem(summaryMessageKey(messageId));
      for (const versionId of message?.versionIds ?? []) {
        await this.storage.removeItem(summaryVersionKey(versionId));
      }
    }
  }

  async repair(): Promise<void> {
    const conversationItems: HistoryIndexItem[] = [];
    const summaryItems: HistoryIndexItem[] = [];
    const referencedTurns = new Set<string>();
    const referencedMessages = new Set<string>();
    const referencedVersions = new Set<string>();

    for (const { key } of await this.listValues("history:conversation:")) {
      const id = key.slice("history:conversation:".length);
      try {
        let conversation = await this.getConversation(id);
        const validTurns = [];
        for (const reference of conversation.turns) {
          const turn = await this.optionalRecord(turnKey(reference.id), parseConversationTurn);
          if (turn?.conversationId === conversation.id) {
            validTurns.push(reference);
            referencedTurns.add(reference.id);
          }
        }
        if (validTurns.length !== conversation.turns.length) {
          conversation = parseConversationRecord({ ...conversation, turns: validTurns });
          await this.storage.setItem(conversationKey(id), conversation);
        }
        conversationItems.push(await this.conversationIndexItem(conversation));
      } catch {}
    }

    for (const { key } of await this.listValues("history:summary:")) {
      const id = key.slice("history:summary:".length);
      const session = await this.loadSummary(id, true);
      if (!session) continue;
      summaryItems.push(summaryIndexItem(session));
      for (const message of session.messages) {
        referencedMessages.add(message.id);
        for (const version of message.versions ?? []) {
          referencedVersions.add(version.id);
        }
      }
    }

    await this.removeUnreferenced("history:turn:", referencedTurns);
    await this.removeUnreferenced("history:summary-message:", referencedMessages);
    await this.removeUnreferenced("history:summary-version:", referencedVersions);
    await this.writeIndex("conversation", conversationItems);
    await this.writeIndex("summary", summaryItems);
    if (this.enforceLimits) {
      await enforceRetention(this, {
        protectedIds: new Set(
          this.currentConversationId ? [this.currentConversationId] : [],
        ),
      });
    }
  }

  private async currentConversation(
    providerIds: readonly ProviderId[],
  ): Promise<ConversationRecord | undefined> {
    if (this.forceNewConversation || !this.currentConversationId) return undefined;
    const current = await this.optionalRecord(
      conversationKey(this.currentConversationId),
      parseConversationRecord,
    );
    if (!current || !sameProviders(current.providerIds, providerIds)) return undefined;
    return current;
  }

  private async conversationIndexItem(
    conversation: ConversationRecord,
  ): Promise<HistoryIndexItem> {
    let bytes = estimateBytes(conversation);
    for (const reference of conversation.turns) {
      const turn = await this.optionalRecord(turnKey(reference.id), parseConversationTurn);
      if (turn) bytes += estimateBytes(turn);
    }
    return {
      id: conversation.id,
      kind: "conversation",
      title: conversation.title,
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt,
      byteEstimate: bytes,
    };
  }

  private async enforceIfNeeded(
    incomingRecord: HistoryIndexItem,
    protectedIds: ReadonlySet<string>,
  ): Promise<void> {
    if (!this.enforceLimits) return;
    await enforceRetention(this, { protectedIds, incomingRecord });
  }

  private async indexItems(kind: HistoryKind): Promise<HistoryIndexItem[]> {
    const entries = await this.listValues(indexPrefix(kind));
    const items: HistoryIndexItem[] = [];
    for (const entry of entries) {
      try {
        if (!Array.isArray(entry.value)) throw new Error("history-index");
        items.push(...entry.value.map(parseHistoryIndexItem).filter(
          (item) => item.kind === kind,
        ));
      } catch {
        await this.quarantine(entry.key, entry.value);
      }
    }
    return deduplicate(items);
  }

  private async upsertIndex(item: HistoryIndexItem): Promise<void> {
    const items = (await this.indexItems(item.kind)).filter(({ id }) => id !== item.id);
    items.push(item);
    await this.writeIndex(item.kind, items);
  }

  private async writeIndex(
    kind: HistoryKind,
    values: readonly HistoryIndexItem[],
  ): Promise<void> {
    const items = deduplicate(values.map(parseHistoryIndexItem)).sort(newestFirst);
    const existing = (await this.listValues(indexPrefix(kind))).map(({ key }) => key);
    const nextKeys = new Set<string>();
    for (let offset = 0; offset < items.length; offset += INDEX_PAGE_SIZE) {
      const key = indexPageKey(kind, offset / INDEX_PAGE_SIZE);
      nextKeys.add(key);
      await this.storage.setItem(key, items.slice(offset, offset + INDEX_PAGE_SIZE));
    }
    for (const key of existing) {
      if (!nextKeys.has(key)) await this.storage.removeItem(key);
    }
  }

  private async loadSummary(
    id: string,
    tolerateDangling: boolean,
  ): Promise<SummarySession | undefined> {
    const anchor = await this.optionalRecord(summaryKey(id), parseStoredAnchor);
    if (!anchor) return undefined;
    const messages: SummaryMessage[] = [];
    let changed = false;
    for (const messageId of anchor.messageIds) {
      const stored = await this.optionalStoredMessage(messageId);
      if (!stored) {
        if (!tolerateDangling) throw new Error("history-summary-message-not-found");
        changed = true;
        continue;
      }
      const versions: SummaryVersion[] = [];
      for (const versionId of stored.versionIds ?? []) {
        const version = await this.optionalRecord(
          summaryVersionKey(versionId),
          parseSummaryVersion,
        );
        if (version) versions.push(version);
        else if (tolerateDangling) changed = true;
        else throw new Error("history-summary-version-not-found");
      }
      try {
        const message = parseSummaryMessage({
          ...stored,
          versions: stored.role === "assistant" ? versions : undefined,
          currentVersionId: versions.some(({ id }) => id === stored.currentVersionId)
            ? stored.currentVersionId
            : undefined,
        });
        messages.push(message);
        if (tolerateDangling && changed) {
          await this.storage.setItem(summaryMessageKey(message.id), storedMessage(message));
        }
      } catch {
        if (!tolerateDangling) throw new Error("history-summary-message");
        changed = true;
      }
    }
    let session: SummarySession;
    try {
      session = parseSummarySession({ ...anchor, messages });
    } catch {
      await this.quarantine(summaryKey(id), anchor);
      return undefined;
    }
    if (tolerateDangling && changed) {
      await this.storage.setItem(summaryKey(id), storedAnchor(session));
    }
    return session;
  }

  private async optionalStoredMessage(
    id: string,
  ): Promise<StoredSummaryMessage | undefined> {
    return this.optionalRecord(summaryMessageKey(id), parseStoredMessage);
  }

  private async readRawAnchor(id: string): Promise<StoredSummaryAnchor | undefined> {
    return this.optionalRecord(summaryKey(id), parseStoredAnchor);
  }

  private async versionIds(messageIds: readonly string[]): Promise<string[]> {
    const result: string[] = [];
    for (const id of messageIds) {
      const message = await this.optionalStoredMessage(id);
      result.push(...message?.versionIds ?? []);
    }
    return result;
  }

  private async requiredRecord<T>(
    key: string,
    parse: (value: unknown) => T,
    missing: string,
  ): Promise<T> {
    const value = await this.optionalRecord(key, parse);
    if (!value) throw new Error(missing);
    return value;
  }

  private async optionalRecord<T>(
    key: string,
    parse: (value: unknown) => T,
  ): Promise<T | undefined> {
    const value = await this.storage.getItem<unknown>(key);
    if (value === undefined) return undefined;
    try {
      return parse(value);
    } catch {
      await this.quarantine(key, value);
      return undefined;
    }
  }

  private async listValues(
    prefix: string,
  ): Promise<Array<{ key: string; value: unknown }>> {
    const result: Array<{ key: string; value: unknown }> = [];
    let cursor: string | undefined;
    do {
      const page = await this.storage.listItems<unknown>({
        prefix,
        cursor,
        limit: INDEX_PAGE_SIZE,
        includeValues: true,
      });
      for (const item of page.items) {
        const value = item.value === undefined
          ? await this.storage.getItem<unknown>(item.key)
          : item.value;
        if (value !== undefined) result.push({ key: item.key, value });
      }
      cursor = page.nextCursor;
    } while (cursor);
    return result;
  }

  private async removeUnreferenced(
    prefix: string,
    referenced: ReadonlySet<string>,
  ): Promise<void> {
    for (const { key } of await this.listValues(prefix)) {
      const id = key.slice(prefix.length);
      if (!referenced.has(id)) await this.storage.removeItem(key);
    }
  }

  private async quarantine(key: string, value: unknown): Promise<void> {
    const quarantineKey = `history:quarantine:${encodeURIComponent(key)}`;
    try {
      await this.storage.setItem(quarantineKey, {
        key,
        value,
        quarantinedAt: this.now(),
      });
    } finally {
      await this.storage.removeItem(key);
    }
  }
}

function storedAnchor(session: SummarySession): StoredSummaryAnchor {
  return {
    schemaVersion: 1,
    id: session.id,
    sourceConversationId: session.sourceConversationId,
    sourceTurnId: session.sourceTurnId,
    title: session.title,
    roleId: session.roleId,
    providerIds: [...session.providerIds],
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    contextRounds: session.contextRounds,
    messageIds: session.messages.map(({ id }) => id),
  };
}

function storedMessage(message: SummaryMessage): StoredSummaryMessage {
  return {
    id: message.id,
    role: message.role,
    createdAt: message.createdAt,
    content: message.content,
    versionIds: message.versions?.map(({ id }) => id),
    currentVersionId: message.currentVersionId,
  };
}

function parseStoredAnchor(value: unknown): StoredSummaryAnchor {
  const candidate = value as Partial<StoredSummaryAnchor> | undefined;
  if (
    !candidate
    || candidate.schemaVersion !== 1
    || !isSafeHistoryId(candidate.id)
    || !isSafeHistoryId(candidate.sourceConversationId)
    || !isSafeHistoryId(candidate.sourceTurnId)
    || !Array.isArray(candidate.messageIds)
    || candidate.messageIds.length > 1_000
    || !candidate.messageIds.every(isSafeHistoryId)
  ) {
    throw new Error("history-summary");
  }
  parseSummarySession({ ...candidate, messages: [] });
  return candidate as StoredSummaryAnchor;
}

function parseStoredMessage(value: unknown): StoredSummaryMessage {
  const candidate = value as Partial<StoredSummaryMessage> | undefined;
  if (
    !candidate
    || !isSafeHistoryId(candidate.id)
    || (candidate.role !== "user" && candidate.role !== "assistant")
    || typeof candidate.createdAt !== "number"
    || !Number.isFinite(candidate.createdAt)
    || candidate.createdAt < 0
    || (candidate.content !== undefined && typeof candidate.content !== "string")
    || (
      candidate.versionIds !== undefined
      && (
        !Array.isArray(candidate.versionIds)
        || candidate.versionIds.length > 100
        || !candidate.versionIds.every(isSafeHistoryId)
      )
    )
  ) {
    throw new Error("history-summary-message");
  }
  return candidate as StoredSummaryMessage;
}

function summaryIndexItem(session: SummarySession): HistoryIndexItem {
  return {
    id: session.id,
    kind: "summary",
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    byteEstimate: estimateBytes(session),
  };
}

function estimateBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

function titleFrom(prompt: string): string {
  const normalized = prompt.trim().replace(/\s+/g, " ");
  return [...normalized].slice(0, 80).join("");
}

function sameProviders(
  left: readonly ProviderId[],
  right: readonly ProviderId[],
): boolean {
  return left.length === right.length
    && [...left].sort().every((id, index) => id === [...right].sort()[index]);
}

function newestFirst(left: HistoryIndexItem, right: HistoryIndexItem): number {
  return right.updatedAt - left.updatedAt
    || right.createdAt - left.createdAt
    || right.id.localeCompare(left.id);
}

function deduplicate(items: readonly HistoryIndexItem[]): HistoryIndexItem[] {
  const records = new Map<string, HistoryIndexItem>();
  for (const item of items) {
    const key = `${item.kind}:${item.id}`;
    const existing = records.get(key);
    if (!existing || item.updatedAt > existing.updatedAt) records.set(key, item);
  }
  return [...records.values()];
}

function encodeCursor(offset: number): string {
  return `history-${offset.toString(36)}`;
}

function decodeCursor(cursor?: string): number {
  if (cursor === undefined) return 0;
  const match = /^history-([0-9a-z]+)$/.exec(cursor);
  if (!match) throw new Error("history-invalid-cursor");
  const offset = Number.parseInt(match[1], 36);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new Error("history-invalid-cursor");
  }
  return offset;
}

function indexPrefix(kind: HistoryKind): string {
  return `history:index:${kind}:`;
}

function indexPageKey(kind: HistoryKind, page: number): string {
  return `${indexPrefix(kind)}${page.toString().padStart(6, "0")}`;
}

function conversationKey(id: string): string {
  return `history:conversation:${id}`;
}

function turnKey(id: string): string {
  return `history:turn:${id}`;
}

function summaryKey(id: string): string {
  return `history:summary:${id}`;
}

function summaryMessageKey(id: string): string {
  return `history:summary-message:${id}`;
}

function summaryVersionKey(id: string): string {
  return `history:summary-version:${id}`;
}
