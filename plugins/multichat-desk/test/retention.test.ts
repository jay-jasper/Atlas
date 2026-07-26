import { describe, expect, it } from "vitest";
import {
  enforceRetention,
  type RetentionTarget,
} from "../src/history/retention.js";
import type { HistoryIndexItem } from "../src/history/models.js";

describe("history retention", () => {
  it("evicts oldest inactive records until count and bytes fit", async () => {
    const target = new FakeRetentionTarget(
      Array.from({ length: 1_002 }, (_, index) => item(
        index,
        Math.ceil(29 * 1_024 * 1_024 / 1_002),
      )),
    );

    const removed = await enforceRetention(target, {
      protectedIds: new Set(["record-0", "record-1", "record-500"]),
    });
    const remaining = await target.allIndexItems();

    expect(remaining.length).toBeLessThanOrEqual(1_000);
    expect(remaining.reduce((sum, entry) => sum + entry.byteEstimate, 0))
      .toBeLessThanOrEqual(28 * 1_024 * 1_024);
    expect(target.ids()).toContain("record-0");
    expect(target.ids()).toContain("record-1");
    expect(target.ids()).toContain("record-500");
    expect(removed[0]).toBe("record-2");
  });

  it("rejects one impossible incoming record before deleting history", async () => {
    const target = new FakeRetentionTarget([item(1, 100)]);

    await expect(enforceRetention(target, {
      protectedIds: new Set(),
      incomingRecord: item(2, 28 * 1_024 * 1_024 + 1),
    })).rejects.toThrow("history-record-too-large");
    expect(target.deleted).toEqual([]);
  });
});

function item(index: number, byteEstimate: number): HistoryIndexItem {
  return {
    id: `record-${index}`,
    kind: index % 2 === 0 ? "conversation" : "summary",
    title: `Record ${index}`,
    createdAt: index,
    updatedAt: index,
    byteEstimate,
  };
}

class FakeRetentionTarget implements RetentionTarget {
  readonly deleted: string[] = [];

  constructor(private records: HistoryIndexItem[]) {}

  async allIndexItems(): Promise<HistoryIndexItem[]> {
    return [...this.records];
  }

  async delete(kind: HistoryIndexItem["kind"], id: string): Promise<void> {
    this.deleted.push(id);
    this.records = this.records.filter(
      (record) => record.kind !== kind || record.id !== id,
    );
  }

  ids(): string[] {
    return this.records.map(({ id }) => id);
  }
}
