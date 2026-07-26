import React from "react";
import { act } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import {
  createAtlasRoot,
  type UiNode,
  type UiPatch,
  type UiSink,
} from "@atlas/react-renderer";
import type {
  WebViewAutomationPlan,
  WebViewAutomationResult,
} from "@atlas/api";
import Quick from "../src/quick.js";
import { providerById } from "../src/providers/catalog.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

class Sink implements UiSink {
  open() {}
  patch(_patches: UiPatch[]) {}
  close() {}
}

class MemoryStorage {
  readonly values = new Map<string, unknown>();

  async getItem<T>(key: string): Promise<T | undefined> {
    return this.values.get(key) as T | undefined;
  }

  async setItem(key: string, value: unknown): Promise<void> {
    this.values.set(key, value);
  }

  async removeItem(key: string): Promise<void> {
    this.values.delete(key);
  }
}

function allNodes(node: UiNode | undefined): UiNode[] {
  if (!node) return [];
  return [node, ...(node.children ?? []).flatMap(allNodes)];
}

function node(root: ReturnType<typeof createAtlasRoot>, id: string): UiNode {
  const found = allNodes(root.snapshot()).find((candidate) => candidate.id === id);
  if (!found) throw new Error(`node-missing:${id}`);
  return found;
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("MultiChat quick command", () => {
  it("repairs the saved provider and mounts one catalog-profile WebView", async () => {
    const storage = new MemoryStorage();
    storage.values.set("multichat.quick.provider.v1", "missing-provider");
    const root = createAtlasRoot(new Sink());
    const view = <Quick dependencies={{ storage }} />;
    root.render(view);
    await act(async () => {
      await settle();
    });
    root.render(view);

    expect(node(root, "quick-provider").value).toBe("chatgpt");
    const webViews = allNodes(root.snapshot()).filter(({ kind }) => kind === "web-view");
    expect(webViews).toHaveLength(1);
    expect(webViews[0]).toEqual(expect.objectContaining({
      id: "quick-chatgpt",
      url: providerById("chatgpt").startUrl,
      profile: providerById("chatgpt").profile,
      persistent: true,
    }));
  });

  it("persists provider changes, carries unsent text, then clears the old input", async () => {
    const storage = new MemoryStorage();
    const calls: Array<{ nodeId: string; kind: string; value?: string }> = [];
    const automation = {
      async run(plan: WebViewAutomationPlan): Promise<WebViewAutomationResult> {
        const step = plan.steps.at(-1)!;
        calls.push({
          nodeId: plan.nodeId,
          kind: step.kind,
          value: "value" in step ? step.value : undefined,
        });
        return {
          nodeId: plan.nodeId,
          completedSteps: plan.steps.length,
          output: step.kind === "extract" ? "unsent draft" : undefined,
        };
      },
    };
    const root = createAtlasRoot(new Sink());
    const view = <Quick dependencies={{
      storage,
      automation,
      delay: async () => {},
    }} />;
    root.render(view);
    await act(async () => {
      await settle();
    });
    root.render(view);

    await act(async () => {
      root.dispatch({
        kind: "dropdown-changed",
        id: "quick-provider",
        value: "gemini",
      });
      await settle();
      await settle();
    });
    root.render(view);

    expect(node(root, "quick-provider").value).toBe("gemini");
    expect(allNodes(root.snapshot()).filter(({ kind }) => kind === "web-view"))
      .toHaveLength(1);
    expect(storage.values.get("multichat.quick.provider.v1")).toBe("gemini");
    expect(storage.values.has("multichat.quick.pending-draft.v1")).toBe(false);
    expect(calls).toEqual([
      { nodeId: "quick-chatgpt", kind: "extract", value: undefined },
      { nodeId: "quick-gemini", kind: "replaceText", value: "unsent draft" },
      { nodeId: "quick-chatgpt", kind: "replaceText", value: "" },
    ]);
  });

  it("preserves a failed carry and retries it without losing the draft", async () => {
    const storage = new MemoryStorage();
    let failInsert = true;
    const calls: WebViewAutomationPlan[] = [];
    const automation = {
      async run(plan: WebViewAutomationPlan): Promise<WebViewAutomationResult> {
        calls.push(plan);
        const step = plan.steps.at(-1)!;
        if (step.kind === "extract") {
          return { nodeId: plan.nodeId, completedSteps: 1, output: "keep me" };
        }
        if (
          step.kind === "replaceText"
          && "value" in step
          && step.value
          && failInsert
        ) {
          throw Object.assign(new Error("not registered"), {
            code: "webview-node-missing",
          });
        }
        return { nodeId: plan.nodeId, completedSteps: plan.steps.length };
      },
    };
    const root = createAtlasRoot(new Sink());
    const view = <Quick dependencies={{
      storage,
      automation,
      delay: async () => {},
    }} />;
    root.render(view);
    await act(async () => {
      await settle();
    });
    root.render(view);
    await act(async () => {
      root.dispatch({
        kind: "dropdown-changed",
        id: "quick-provider",
        value: "claude",
      });
      await settle();
      await settle();
    });
    root.render(view);

    expect(node(root, "quick-status").value).toBe("failed");
    expect(node(root, "quick-error").value).toBe("webview-node-missing");
    expect(storage.values.get("multichat.quick.pending-draft.v1"))
      .toEqual(expect.objectContaining({ draft: "keep me", toProviderId: "claude" }));
    expect(node(root, "retry-quick-carry")).toBeDefined();

    failInsert = false;
    await act(async () => {
      root.dispatch({
        kind: "action-invoked",
        id: "retry-quick-carry",
        action: "retry-quick-carry",
      });
      await settle();
    });
    root.render(view);
    expect(node(root, "quick-status").value).toBe("ready");
    expect(storage.values.has("multichat.quick.pending-draft.v1")).toBe(false);
    expect(calls.at(-2)?.nodeId).toBe("quick-claude");
    expect(calls.at(-1)?.nodeId).toBe("quick-chatgpt");
  });

  it("aborts active automation when the quick command is disposed", async () => {
    const storage = new MemoryStorage();
    let insertionSignal: AbortSignal | undefined;
    const automation = {
      async run(plan: WebViewAutomationPlan): Promise<WebViewAutomationResult> {
        const step = plan.steps.at(-1)!;
        if (step.kind === "extract") {
          return { nodeId: plan.nodeId, completedSteps: 1, output: "draft" };
        }
        insertionSignal = plan.signal;
        return new Promise<WebViewAutomationResult>((_resolve, reject) => {
          plan.signal?.addEventListener("abort", () => {
            reject(Object.assign(new Error("aborted"), { code: "aborted" }));
          }, { once: true });
        });
      },
    };
    const root = createAtlasRoot(new Sink());
    const view = <Quick dependencies={{
      storage,
      automation,
      delay: async () => {},
    }} />;
    root.render(view);
    await act(async () => {
      await settle();
    });
    root.render(view);
    await act(async () => {
      root.dispatch({
        kind: "dropdown-changed",
        id: "quick-provider",
        value: "gemini",
      });
      await settle();
    });
    expect(insertionSignal?.aborted).toBe(false);

    act(() => root.unmount());
    expect(insertionSignal?.aborted).toBe(true);
  });
});
