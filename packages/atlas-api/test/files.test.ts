import { afterEach, describe, expect, it } from "vitest";
import { files, installHost, unloadHost } from "../src/index.js";

afterEach(unloadHost);

describe("chunked file saves", () => {
  it("serializes begin, increasing chunks, finish, and cancel", async () => {
    const calls: unknown[] = [];
    installHost({
      async request<T>(_capability: string, payload: unknown): Promise<T> {
        calls.push(payload);
        const action = (payload as { action: string }).action;
        if (action === "begin") return { id: "save-1" } as T;
        if (action === "finish") return { fileName: "report.md" } as T;
        return undefined as T;
      },
    });

    expect(await files.beginSave({
      suggestedName: "report.md",
      contentType: "text/markdown",
      totalBytes: 11,
    })).toEqual({ id: "save-1" });
    await files.appendSave("save-1", 0, "hello ");
    await files.appendSave("save-1", 1, "world");
    expect(await files.finishSave("save-1")).toEqual({ fileName: "report.md" });
    await files.cancelSave("save-1");
    expect(calls.map((payload) => (payload as { action: string }).action)).toEqual([
      "begin",
      "append",
      "append",
      "finish",
      "cancel",
    ]);
    expect(calls.slice(1, 3).map((payload) => (payload as { index: number }).index)).toEqual([0, 1]);
  });

  it("maps panel cancellation to undefined", async () => {
    installHost({ async request<T>(): Promise<T> { return null as T; } });
    await expect(files.beginSave({
      suggestedName: "report.md",
      contentType: "text/markdown",
      totalBytes: 0,
    })).resolves.toBeUndefined();
  });

  it("rejects unsafe names, totals, and chunks before dispatch", async () => {
    await expect(files.beginSave({
      suggestedName: "../report.md",
      contentType: "text/markdown",
      totalBytes: 0,
    })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(files.beginSave({
      suggestedName: "report.txt",
      contentType: "text/markdown",
      totalBytes: 0,
    })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(files.appendSave("save", 0, "你".repeat(22_000)))
      .rejects.toMatchObject({ code: "invalid-argument" });
    await expect(files.appendSave("", 0, "ok"))
      .rejects.toMatchObject({ code: "invalid-argument" });
  });
});
