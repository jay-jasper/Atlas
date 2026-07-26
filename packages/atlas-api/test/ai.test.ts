import { afterEach, describe, expect, it } from "vitest";
import { ai, installHost, unloadHost } from "../src/index.js";

afterEach(unloadHost);

describe("Atlas AI capability", () => {
  it("serializes a bounded stateless job lifecycle", async () => {
    const calls: Array<{ capability: string; payload: unknown }> = [];
    installHost({
      async request<T>(capability: string, payload: unknown): Promise<T> {
        calls.push({ capability, payload });
        if ((payload as { action: string }).action === "status") {
          return {
            configured: true,
            engineKind: "byok",
            engineName: "OpenAI",
            reasoningAvailable: true,
          } as T;
        }
        if ((payload as { action: string }).action === "start") {
          return {
            jobId: "job-1",
            cursor: 0,
            engineKind: "byok",
            engineName: "OpenAI",
          } as T;
        }
        if ((payload as { action: string }).action === "next") {
          return {
            jobId: "job-1",
            cursor: 1,
            events: [{ sequence: 1, kind: "content", text: "ok" }],
          } as T;
        }
        return undefined as T;
      },
    });

    await ai.status();
    await ai.start({
      systemPrompt: "role",
      messages: [{ role: "user", content: "question" }],
    });
    await ai.next("job-1", 0);
    await ai.cancel("job-1");
    expect(calls.map((call) => call.capability)).toEqual([
      "ai.generate",
      "ai.generate",
      "ai.generate",
      "ai.generate",
    ]);
    expect(calls.map((call) => (call.payload as { action: string }).action)).toEqual([
      "status",
      "start",
      "next",
      "cancel",
    ]);
  });

  it("rejects a start request above 192 KiB", async () => {
    await expect(ai.start({
      systemPrompt: "role",
      messages: [{ role: "user", content: "你".repeat(70_000) }],
    })).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("rejects invalid roles, cursors, and empty job identifiers", async () => {
    await expect(ai.start({
      systemPrompt: "",
      messages: [{ role: "system" as "user", content: "no" }],
    })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(ai.next(" ", 0)).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(ai.next("job", -1)).rejects.toMatchObject({ code: "invalid-argument" });
  });
});
