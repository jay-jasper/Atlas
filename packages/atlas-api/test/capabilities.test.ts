import { describe, expect, it } from "vitest";
import { Clipboard, atlasFetch, installHost, webview, type AtlasHost } from "../src/index.js";
describe("capability mapping", () => {
  it("maps clipboard and https requests", async () => {
    const capabilities: string[] = [];
    const fake: AtlasHost = { async request<T>(capability: string): Promise<T> {
      capabilities.push(capability);
      return (capability === "network.https" ? { status: 200, headers: {}, body: "[]" } : undefined) as T;
    }};
    installHost(fake);
    await Clipboard.readText();
    await atlasFetch("https://api.example.com/items");
    expect(capabilities).toEqual(["clipboard.read", "network.https"]);
  });

  it("maps bounded webview plans to the automation capability", async () => {
    const calls: Array<{ capability: string; payload: unknown }> = [];
    installHost({
      async request<T>(capability: string, payload: unknown): Promise<T> {
        calls.push({ capability, payload });
        return { nodeId: "chatgpt", completedSteps: 1, output: "ready" } as T;
      },
    });

    await webview.run({
      nodeId: "chatgpt",
      expectedHost: "chatgpt.com",
      timeoutMs: 5_000,
      steps: [{ kind: "extract", selectors: ["body"], format: "text" }],
    });

    expect(calls).toEqual([{
      capability: "ui.webview.automation",
      payload: {
        resource: "chatgpt.com",
        nodeId: "chatgpt",
        expectedHost: "chatgpt.com",
        timeoutMs: 5_000,
        steps: [{
          kind: "extract",
          selectors: ["body"],
          matchPolicy: "firstVisible",
          format: "text",
        }],
      },
    }]);
  });

  it("rejects raw schemes and empty selector lists before host dispatch", async () => {
    await expect(webview.run({
      nodeId: "pane",
      expectedHost: "https://chatgpt.com",
      timeoutMs: 5_000,
      steps: [{ kind: "wait", selectors: [] }],
    })).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("enforces selector limits by UTF-8 bytes without browser globals", async () => {
    await expect(webview.run({
      nodeId: "pane",
      expectedHost: "chatgpt.com",
      timeoutMs: 5_000,
      steps: [{ kind: "wait", selectors: ["😀".repeat(600)] }],
    })).rejects.toMatchObject({ code: "invalid-argument" });
  });
});
