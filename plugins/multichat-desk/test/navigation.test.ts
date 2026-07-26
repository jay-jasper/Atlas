import { describe, expect, it, vi } from "vitest";
import { createNavigation } from "../src/state/navigation.js";

describe("MultiChat navigation", () => {
  it("moves among workspace, task assignment, debate, summary, and history routes", () => {
    const navigation = createNavigation();
    const listener = vi.fn();
    const unsubscribe = navigation.subscribe(listener);

    navigation.navigate({ kind: "task-assignment" });
    navigation.navigate({ kind: "debate" });
    navigation.navigate({ kind: "summary" });
    navigation.navigate({ kind: "history", tab: "conversation" });
    navigation.navigate({ kind: "workspace" });

    expect(listener.mock.calls.map(([route]) => route.kind)).toEqual([
      "workspace",
      "task-assignment",
      "debate",
      "summary",
      "history",
      "workspace",
    ]);
    unsubscribe();
  });

  it("restores an opened history record and summary identity", () => {
    const navigation = createNavigation({
      kind: "history",
      tab: "summary",
      recordId: "summary-1",
    });

    expect(navigation.snapshot()).toEqual({
      kind: "history",
      tab: "summary",
      recordId: "summary-1",
    });
    navigation.navigate({ kind: "summary", summaryId: "summary-1" });
    expect(navigation.snapshot()).toEqual({
      kind: "summary",
      summaryId: "summary-1",
    });
  });
});
