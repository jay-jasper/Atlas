import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Action,
  ActionPanel,
  Detail,
  Form,
  HStack,
  List,
  Text,
  VStack,
  files as atlasFiles,
} from "@atlas/api";
import {
  conversationMarkdown,
  markdownFileName,
  saveMarkdownReport,
  summaryMarkdown,
  type MarkdownSaveHost,
} from "../history/export.js";
import type {
  ConversationRecord,
  ConversationTurn,
  HistoryIndexItem,
  HistoryKind,
  HistoryPage,
} from "../history/models.js";
import { enforceRetention } from "../history/retention.js";
import {
  searchHistory,
  type HistorySearchSource,
} from "../history/search.js";
import type { SummarySession } from "../summaries/models.js";
import { markdownPages } from "./SummaryMessage.js";

const PAGE_SIZE = 25;
const RETENTION_RECORDS = 1_000;
const RETENTION_BYTES = 28 * 1_024 * 1_024;

export interface HistoryViewRepository extends HistorySearchSource {
  page(kind: HistoryKind, cursor?: string, limit?: number): Promise<HistoryPage>;
  delete(kind: HistoryKind, id: string): Promise<void>;
  openConversation?(id: string): Promise<ConversationRecord>;
}

interface OpenConversation {
  item: HistoryIndexItem;
  kind: "conversation";
  conversation: ConversationRecord;
  turns: ConversationTurn[];
}

interface OpenSummary {
  item: HistoryIndexItem;
  kind: "summary";
  summary: SummarySession;
  sourceAvailable: boolean;
}

type OpenRecord = OpenConversation | OpenSummary;

interface DeleteTarget {
  kind: HistoryKind;
  id: string;
}

export function HistoryView({
  repository,
  initialTab = "conversation",
  files = atlasFiles,
  onBack,
}: {
  readonly repository: HistoryViewRepository;
  readonly initialTab?: HistoryKind;
  readonly files?: MarkdownSaveHost;
  readonly onBack?: () => void;
}) {
  const [tab, setTab] = useState<HistoryKind>(initialTab);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<HistoryIndexItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string>();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<DeleteTarget[]>();
  const [opened, setOpened] = useState<OpenRecord>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [refreshKey, setRefreshKey] = useState(0);
  const [includeReasoning, setIncludeReasoning] = useState(false);
  const [exportStatus, setExportStatus] = useState<string>();
  const [exportError, setExportError] = useState<string>();
  const searchGeneration = useRef(0);
  const openGeneration = useRef(0);

  useEffect(() => {
    const generation = ++searchGeneration.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLoading(true);
    setError(undefined);
    setItems([]);
    setNextCursor(undefined);
    setSelectedIds(new Set());

    if (query.trim()) {
      timer = setTimeout(() => {
        void loadHistoryPage(
          repository,
          tab,
          query,
          undefined,
          generation,
          searchGeneration,
        ).then((page) => {
          if (!page || generation !== searchGeneration.current) return;
          setItems(page.items);
          setNextCursor(page.nextCursor);
          setLoading(false);
        }).catch(() => {
          if (generation !== searchGeneration.current) return;
          setError("History search failed");
          setLoading(false);
        });
      }, 250);
    } else {
      void repository.page(tab, undefined, PAGE_SIZE).then((page) => {
        if (generation !== searchGeneration.current) return;
        setItems(page.items);
        setNextCursor(page.nextCursor);
        setLoading(false);
      }).catch(() => {
        if (generation !== searchGeneration.current) return;
        setError("History could not be loaded");
        setLoading(false);
      });
    }
    return () => {
      if (timer) clearTimeout(timer);
      searchGeneration.current += 1;
    };
  }, [query, refreshKey, repository, tab]);

  useEffect(() => () => {
    searchGeneration.current += 1;
    openGeneration.current += 1;
  }, []);

  async function loadMore(): Promise<void> {
    if (!nextCursor || loading) return;
    const generation = searchGeneration.current;
    setLoading(true);
    try {
      const page = query.trim()
        ? await loadHistoryPage(
          repository,
          tab,
          query,
          nextCursor,
          generation,
          searchGeneration,
        )
        : await repository.page(tab, nextCursor, PAGE_SIZE);
      if (!page || generation !== searchGeneration.current) return;
      setItems((current) => deduplicateItems([...current, ...page.items]));
      setNextCursor(page.nextCursor);
    } catch {
      if (generation === searchGeneration.current) {
        setError("History could not be loaded");
      }
    } finally {
      if (generation === searchGeneration.current) setLoading(false);
    }
  }

  async function openRecord(item: HistoryIndexItem): Promise<void> {
    const generation = ++openGeneration.current;
    setLoading(true);
    setError(undefined);
    try {
      if (item.kind === "conversation") {
        const conversation = repository.openConversation
          ? await repository.openConversation(item.id)
          : await repository.getConversation(item.id);
        const turns = await Promise.all(
          conversation.turns.map(({ id }) => repository.getTurn(id)),
        );
        if (generation !== openGeneration.current) return;
        setOpened({ item, kind: "conversation", conversation, turns });
      } else {
        const summary = await repository.getSummary(item.id);
        let sourceAvailable = true;
        try {
          await repository.getConversation(summary.sourceConversationId);
        } catch {
          sourceAvailable = false;
        }
        if (generation !== openGeneration.current) return;
        setOpened({ item, kind: "summary", summary, sourceAvailable });
      }
      setExportStatus(undefined);
      setExportError(undefined);
      setIncludeReasoning(false);
    } catch {
      if (generation === openGeneration.current) {
        setError("History record could not be opened");
      }
    } finally {
      if (generation === openGeneration.current) setLoading(false);
    }
  }

  function requestDelete(targets: readonly DeleteTarget[]): void {
    setPendingDelete(deduplicateTargets(targets));
  }

  async function confirmDelete(): Promise<void> {
    const targets = pendingDelete ?? [];
    if (targets.length === 0) return;
    setLoading(true);
    setError(undefined);
    try {
      for (const target of targets) {
        await repository.delete(target.kind, target.id);
      }
      const deletingOpen = opened
        ? targets.some(({ kind, id }) => kind === opened.kind && id === opened.item.id)
        : false;
      if (deletingOpen) {
        openGeneration.current += 1;
        setOpened(undefined);
      }
      setPendingDelete(undefined);
      setSelectedIds(new Set());
      await enforceRetention(repository, {
        maxCount: RETENTION_RECORDS,
        maxBytes: RETENTION_BYTES,
        protectedIds: new Set(
          !deletingOpen && opened ? [opened.item.id] : [],
        ),
      });
      setRefreshKey((value) => value + 1);
    } catch {
      setError("History deletion failed");
      setLoading(false);
    }
  }

  async function exportOpened(): Promise<void> {
    if (!opened) return;
    setExportStatus(undefined);
    setExportError(undefined);
    try {
      const markdown = opened.kind === "conversation"
        ? conversationMarkdown({
          conversation: opened.conversation,
          turns: opened.turns,
        })
        : summaryMarkdown(opened.summary, includeReasoning);
      const result = await saveMarkdownReport(
        files,
        markdownFileName(opened.item.title),
        markdown,
        false,
      );
      setExportStatus(
        result.cancelled
          ? "Export cancelled"
          : `Exported ${result.fileName ?? "Markdown report"}`,
      );
    } catch {
      setExportError("Export failed");
    }
  }

  if (opened) {
    const markdown = opened.kind === "conversation"
      ? conversationMarkdown({
        conversation: opened.conversation,
        turns: opened.turns,
      })
      : summaryMarkdown(opened.summary, includeReasoning);
    return (
      <VStack id="history-detail">
        <HStack id="history-detail-toolbar">
          <Action
            id="history-detail-back"
            title="History"
            icon="arrow.left"
            onAction={() => {
              openGeneration.current += 1;
              setOpened(undefined);
            }}
          />
          <Action
            id="history-export"
            title="Export Markdown"
            icon="square.and.arrow.down"
            onAction={() => void exportOpened()}
          />
          <Action
            id="history-delete-open"
            title="Delete"
            icon="trash"
            onAction={() => requestDelete([{
              kind: opened.kind,
              id: opened.item.id,
            }])}
          />
        </HStack>
        <Text id="history-detail-title" value={opened.item.title}>
          {opened.item.title}
        </Text>
        {opened.kind === "summary" && (
          <Text
            id="history-source-status"
            value={opened.sourceAvailable ? "Source available" : "Source unavailable"}
          >
            {opened.sourceAvailable ? "Source available" : "Source unavailable"}
          </Text>
        )}
        {opened.kind === "summary" && (
          <Form.Checkbox
            id="history-export-reasoning"
            label="Include reasoning in export"
            value={includeReasoning}
            onChange={setIncludeReasoning}
          />
        )}
        <PagedHistoryMarkdown markdown={markdown} />
        {exportStatus && (
          <Text id="history-export-status" value={exportStatus}>
            {exportStatus}
          </Text>
        )}
        {exportError && (
          <Text id="history-export-error" value={exportError}>
            {exportError}
          </Text>
        )}
        {error && (
          <Text id="history-error" value={error}>{error}</Text>
        )}
        <DeleteConfirmation
          targets={pendingDelete}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setPendingDelete(undefined)}
        />
      </VStack>
    );
  }

  return (
    <VStack id="history-view">
      <HStack id="history-toolbar">
        {onBack && (
          <Action
            id="history-back"
            title="Workspace"
            icon="arrow.left"
            onAction={onBack}
          />
        )}
        <Action
          id="history-tab-conversation"
          title="Conversations"
          selected={tab === "conversation"}
          onAction={() => setTab("conversation")}
        />
        <Action
          id="history-tab-summary"
          title="Summaries"
          selected={tab === "summary"}
          onAction={() => setTab("summary")}
        />
        <Text
          id="history-tab-label"
          value={tab === "conversation" ? "Conversations" : "Summaries"}
        >
          {tab === "conversation" ? "Conversations" : "Summaries"}
        </Text>
      </HStack>
      <List
        id="history-list"
        searchBarPlaceholder="Search full history"
        isLoading={loading}
        onSearchTextChange={setQuery}
      >
        {items.map((item) => {
          const key = historyKey(item.kind, item.id);
          const selected = selectedIds.has(key);
          return (
            <List.Item
              key={key}
              id={`history-item-${item.kind}-${item.id}`}
              title={item.title}
              subtitle={new Date(item.updatedAt).toISOString()}
              accessories={[{ text: selected ? "Selected" : undefined }]}
              actions={(
                <ActionPanel>
                  <Action
                    id={`history-open-${item.id}`}
                    title="Open"
                    onAction={() => void openRecord(item)}
                  />
                  <Action
                    id={`history-select-${item.id}`}
                    title={selected ? "Unselect" : "Select"}
                    selected={selected}
                    onAction={() => setSelectedIds((current) => {
                      const next = new Set(current);
                      if (next.has(key)) next.delete(key);
                      else next.add(key);
                      return next;
                    })}
                  />
                  <Action
                    id={`history-delete-${item.id}`}
                    title="Delete"
                    onAction={() => requestDelete([{
                      kind: item.kind,
                      id: item.id,
                    }])}
                  />
                </ActionPanel>
              )}
            />
          );
        })}
      </List>
      {items.length === 0 && !loading && !error && (
        <Text id="history-empty" value="No history records">
          No history records
        </Text>
      )}
      <HStack id="history-list-actions">
        {nextCursor && (
          <Action
            id="history-load-more"
            title="Load More"
            onAction={() => void loadMore()}
          />
        )}
        {selectedIds.size > 0 && (
          <Action
            id="history-delete-selected"
            title={`Delete ${selectedIds.size} selected`}
            onAction={() => requestDelete(
              [...selectedIds].map(parseHistoryKey),
            )}
          />
        )}
      </HStack>
      {error && (
        <Text id="history-error" value={error}>{error}</Text>
      )}
      <DeleteConfirmation
        targets={pendingDelete}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDelete(undefined)}
      />
    </VStack>
  );
}

function PagedHistoryMarkdown({ markdown }: { readonly markdown: string }) {
  const pages = useMemo(() => markdownPages(markdown), [markdown]);
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [markdown]);
  const boundedPage = Math.min(page, pages.length - 1);
  return (
    <VStack id="history-markdown-pages">
      <Detail id="history-detail-markdown" markdown={pages[boundedPage]} />
      <Text
        id="history-page-status"
        value={`${boundedPage + 1} / ${pages.length}`}
      >
        {`${boundedPage + 1} / ${pages.length}`}
      </Text>
      <HStack id="history-page-actions">
        {boundedPage > 0 && (
          <Action
            id="history-page-previous"
            title="Previous page"
            onAction={() => setPage((value) => Math.max(0, value - 1))}
          />
        )}
        {boundedPage + 1 < pages.length && (
          <Action
            id="history-page-next"
            title="Next page"
            onAction={() => setPage((value) => (
              Math.min(pages.length - 1, value + 1)
            ))}
          />
        )}
      </HStack>
    </VStack>
  );
}

function DeleteConfirmation({
  targets,
  onConfirm,
  onCancel,
}: {
  readonly targets?: readonly DeleteTarget[];
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  if (!targets?.length) return null;
  const title = targets.length === 1
    ? "Delete 1 record?"
    : `Delete ${targets.length} records?`;
  return (
    <VStack id="history-delete-dialog">
      <Text id="history-delete-confirmation" value={title}>{title}</Text>
      <HStack id="history-delete-actions">
        <Action
          id="history-delete-confirm"
          title="Delete"
          onAction={onConfirm}
        />
        <Action
          id="history-delete-cancel"
          title="Cancel"
          onAction={onCancel}
        />
      </HStack>
    </VStack>
  );
}

async function loadHistoryPage(
  repository: HistoryViewRepository,
  kind: HistoryKind,
  query: string,
  cursor: string | undefined,
  generation: number,
  current: { readonly current: number },
): Promise<HistoryPage | undefined> {
  const source: HistorySearchSource = {
    allIndexItems: async () => (
      await repository.allIndexItems()
    ).filter((item) => item.kind === kind),
    getConversation: (id) => repository.getConversation(id),
    getTurn: (id) => repository.getTurn(id),
    getSummary: (id) => repository.getSummary(id),
  };
  const token = { isCurrent: () => current.current === generation };
  const page = await searchHistory(source, query, token, cursor, PAGE_SIZE);
  return token.isCurrent() ? page : undefined;
}

function historyKey(kind: HistoryKind, id: string): string {
  return `${kind}:${id}`;
}

function parseHistoryKey(value: string): DeleteTarget {
  const separator = value.indexOf(":");
  const kind = value.slice(0, separator);
  const id = value.slice(separator + 1);
  if ((kind !== "conversation" && kind !== "summary") || !id) {
    throw new Error("history-selection");
  }
  return { kind, id };
}

function deduplicateItems(items: readonly HistoryIndexItem[]): HistoryIndexItem[] {
  const values = new Map<string, HistoryIndexItem>();
  for (const item of items) values.set(historyKey(item.kind, item.id), item);
  return [...values.values()];
}

function deduplicateTargets(targets: readonly DeleteTarget[]): DeleteTarget[] {
  const values = new Map<string, DeleteTarget>();
  for (const target of targets) {
    values.set(historyKey(target.kind, target.id), target);
  }
  return [...values.values()];
}
