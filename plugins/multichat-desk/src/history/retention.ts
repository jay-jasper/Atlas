import type {
  HistoryIndexItem,
  HistoryKind,
} from "./models.js";

export interface RetentionTarget {
  allIndexItems(): Promise<HistoryIndexItem[]>;
  delete(kind: HistoryKind, id: string): Promise<void>;
}

export interface RetentionOptions {
  readonly protectedIds: ReadonlySet<string>;
  readonly incomingRecord?: HistoryIndexItem;
  readonly maxCount?: number;
  readonly maxBytes?: number;
}

export async function enforceRetention(
  target: RetentionTarget,
  options: RetentionOptions,
): Promise<string[]> {
  const maxCount = options.maxCount ?? 1_000;
  const maxBytes = options.maxBytes ?? 28 * 1_024 * 1_024;
  if (
    options.incomingRecord
    && options.incomingRecord.byteEstimate > maxBytes
  ) {
    throw new Error("history-record-too-large");
  }
  let records = deduplicate(await target.allIndexItems());
  let bytes = records.reduce((sum, item) => sum + item.byteEstimate, 0);
  const candidates = records
    .filter(({ id }) => !options.protectedIds.has(id))
    .sort((left, right) => (
      left.updatedAt - right.updatedAt
      || left.createdAt - right.createdAt
      || left.id.localeCompare(right.id)
    ));
  const removed: string[] = [];
  while ((records.length > maxCount || bytes > maxBytes) && candidates.length > 0) {
    const candidate = candidates.shift()!;
    await target.delete(candidate.kind, candidate.id);
    removed.push(candidate.id);
    records = records.filter(
      (record) => record.kind !== candidate.kind || record.id !== candidate.id,
    );
    bytes -= candidate.byteEstimate;
  }
  return removed;
}

function deduplicate(items: readonly HistoryIndexItem[]): HistoryIndexItem[] {
  const records = new Map<string, HistoryIndexItem>();
  for (const item of items) {
    const key = `${item.kind}:${item.id}`;
    const current = records.get(key);
    if (!current || item.updatedAt > current.updatedAt) records.set(key, item);
  }
  return [...records.values()];
}
