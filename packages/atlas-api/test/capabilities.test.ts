import { describe, expect, it } from "vitest";
import {
  Clipboard,
  atlasFetch,
  files,
  installHost,
  webview,
  type AtlasHost,
} from "../src/index.js";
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

  it("maps bounded user-selected file picks", async () => {
    const calls: Array<{ capability: string; payload: unknown }> = [];
    installHost({
      async request<T>(capability: string, payload: unknown): Promise<T> {
        calls.push({ capability, payload });
        return {
          handle: "550e8400-e29b-41d4-a716-446655440000",
          name: "brief.pdf",
          contentType: "application/pdf",
          size: 42,
        } as T;
      },
    });

    await expect(files.pick({
      allowedContentTypes: ["image/*", "application/pdf"],
      maxBytes: 16 * 1024 * 1024,
    })).resolves.toMatchObject({ name: "brief.pdf", size: 42 });
    expect(calls).toEqual([{
      capability: "files.user-selected",
      payload: {
        action: "pick",
        allowedContentTypes: ["image/*", "application/pdf"],
        maxBytes: 16 * 1024 * 1024,
      },
    }]);
  });

  it("maps advanced webview steps without executable fields", async () => {
    const calls: Array<{ capability: string; payload: unknown }> = [];
    installHost({
      async request<T>(capability: string, payload: unknown): Promise<T> {
        calls.push({ capability, payload });
        return { nodeId: "slot-0-chatgpt", completedSteps: 4 } as T;
      },
    });

    await webview.run({
      nodeId: "slot-0-chatgpt",
      expectedHost: "chatgpt.com",
      timeoutMs: 10_000,
      steps: [
        {
          kind: "click",
          selectors: ["button"],
          texts: ["Deep Research", "深度研究"],
          excludeTexts: ["Search"],
          optional: true,
          delayMs: 500,
        },
        { kind: "hover", selectors: [".generated-image"] },
        {
          kind: "uploadFile",
          selectors: ["input[type=file]", "#prompt-textarea"],
          fileHandle: "550e8400-e29b-41d4-a716-446655440000",
        },
        {
          kind: "downloadImage",
          selectors: ["img.generated"],
          suggestedName: "generated-image.png",
          matchPolicy: "lastVisible",
        },
      ],
    });

    expect(calls[0]).toMatchObject({
      capability: "ui.webview.automation",
      payload: {
        steps: [
          {
            kind: "click",
            texts: ["Deep Research", "深度研究"],
            excludeTexts: ["Search"],
            optional: true,
            delayMs: 500,
          },
          { kind: "hover" },
          {
            kind: "uploadFile",
            fileHandle: "550e8400-e29b-41d4-a716-446655440000",
          },
          {
            kind: "downloadImage",
            suggestedName: "generated-image.png",
            matchPolicy: "lastVisible",
          },
        ],
      },
    });
  });

  it("rejects unsafe advanced file requests before host dispatch", async () => {
    await expect(files.pick({
      allowedContentTypes: ["text/html"],
      maxBytes: 1024,
    })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(files.pick({
      allowedContentTypes: ["image/*"],
      maxBytes: 16 * 1024 * 1024 + 1,
    })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(webview.run({
      nodeId: "pane",
      expectedHost: "chatgpt.com",
      timeoutMs: 5_000,
      steps: [{
        kind: "downloadImage",
        selectors: ["img"],
        suggestedName: "../secret.png",
      }],
    })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(webview.run({
      nodeId: "pane",
      expectedHost: "chatgpt.com",
      timeoutMs: 5_000,
      steps: [{
        kind: "click",
        selectors: ["button"],
        texts: ["x".repeat(513)],
        delayMs: 2_001,
      }],
    })).rejects.toMatchObject({ code: "invalid-argument" });
  });
});
