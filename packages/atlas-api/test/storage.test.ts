import { afterEach, describe, expect, it } from "vitest";
import { installHost, LocalStorage, unloadHost } from "../src/index.js";

afterEach(unloadHost);

describe("plugin storage API", () => {
  it("keeps existing operations source-compatible and adds bounded paging", async () => {
    const calls: Array<{ capability: string; payload: unknown }> = [];
    installHost({
      async request<T>(capability: string, payload: unknown): Promise<T> {
        calls.push({ capability, payload });
        if (capability === "storage.list") {
          return { items: [], nextCursor: undefined } as T;
        }
        return undefined as T;
      },
    });

    await LocalStorage.getItem("key");
    await LocalStorage.setItem("key", { ok: true });
    await LocalStorage.removeItem("key");
    await LocalStorage.allItems();
    await LocalStorage.clear();
    await LocalStorage.listItems({ prefix: "history:", includeValues: true });

    expect(calls.map(({ capability }) => capability)).toEqual([
      "storage.read",
      "storage.write",
      "storage.write",
      "storage.read",
      "storage.write",
      "storage.list",
    ]);
    expect(calls.at(-1)?.payload).toEqual({
      prefix: "history:",
      cursor: undefined,
      limit: 25,
      includeValues: true,
    });
  });

  it("rejects oversized prefixes and page limits", async () => {
    await expect(LocalStorage.listItems({ prefix: "a".repeat(1_025) }))
      .rejects.toMatchObject({ code: "invalid-argument" });
    await expect(LocalStorage.listItems({ prefix: "history:", limit: 51 }))
      .rejects.toMatchObject({ code: "invalid-argument" });
  });
});
