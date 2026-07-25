import { describe, expect, it } from "vitest";
import {
  BroadcastTransaction,
  type AutomationPort,
} from "../src/automation/transaction.js";
import type {
  WebViewAutomationPlan,
  WebViewAutomationResult,
} from "../src/automation/plans.js";
import type { PaneTarget } from "../src/state/model.js";

const targets: PaneTarget[] = [
  { paneId: "slot-0-chatgpt", providerId: "chatgpt", selectorVersion: 17 },
  { paneId: "slot-1-claude", providerId: "claude", selectorVersion: 17 },
];

class FakePort implements AutomationPort {
  readonly plans: WebViewAutomationPlan[] = [];
  handler: (plan: WebViewAutomationPlan) => Promise<WebViewAutomationResult>;

  constructor(
    handler: (plan: WebViewAutomationPlan) => Promise<WebViewAutomationResult>
      = async () => ({ nodeId: "pane", completedSteps: 1 }),
  ) {
    this.handler = handler;
  }

  async run(plan: WebViewAutomationPlan): Promise<WebViewAutomationResult> {
    this.plans.push(plan);
    return this.handler(plan);
  }

  async delay(_ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw Object.assign(new Error("aborted"), { code: "aborted" });
  }
}

function isExtract(plan: WebViewAutomationPlan): boolean {
  return plan.steps.length === 1 && plan.steps[0].kind === "extract";
}

function isClick(plan: WebViewAutomationPlan): boolean {
  return plan.steps.some((step) => step.kind === "click");
}

function replacement(plan: WebViewAutomationPlan): string | undefined {
  return plan.steps.find((step) => step.kind === "replaceText")?.value;
}

function successfulPort(): FakePort {
  const sent = new Set<string>();
  return new FakePort(async (plan) => {
    if (isClick(plan)) sent.add(plan.nodeId);
    if (isExtract(plan)) {
      const selector = plan.steps[0].selectors[0];
      const isResponse = selector.includes("assistant") || selector.includes("streaming");
      return {
        nodeId: plan.nodeId,
        completedSteps: 1,
        output: isResponse
          ? sent.has(plan.nodeId) ? "new answer" : "old answer"
          : "hello",
      };
    }
    return { nodeId: plan.nodeId, completedSteps: plan.steps.length };
  });
}

describe("BroadcastTransaction", () => {
  it("preflights, fills, delays, and verifies without sending", async () => {
    const port = successfulPort();
    const transaction = new BroadcastTransaction(port, {
      tokenFactory: () => "txn-1",
    });

    await transaction.prepare("hello", targets);

    expect(transaction.snapshot().phase).toBe("prepared");
    expect(port.plans.some(isClick)).toBe(false);
    expect(port.plans.filter((plan) => replacement(plan) === "hello")).toHaveLength(2);
    expect(Object.values(transaction.snapshot().panes).map((pane) => pane.baseline))
      .toEqual(["old answer", "old answer"]);
  });

  it("rolls back every filled pane when verification fails", async () => {
    const port = successfulPort();
    port.handler = async (plan) => {
      if (isExtract(plan)) {
        const selector = plan.steps[0].selectors[0];
        const isInput = !selector.includes("assistant") && !selector.includes("streaming");
        return {
          nodeId: plan.nodeId,
          completedSteps: 1,
          output: isInput && plan.nodeId.includes("claude") ? "wrong" : isInput ? "hello" : "old",
        };
      }
      return { nodeId: plan.nodeId, completedSteps: plan.steps.length };
    };
    const transaction = new BroadcastTransaction(port, {
      tokenFactory: () => "txn-1",
    });

    await expect(transaction.prepare("hello", targets)).rejects.toThrow("prepare-failed");

    expect(transaction.snapshot().phase).toBe("editing");
    expect(port.plans.filter((plan) => replacement(plan) === "")).toHaveLength(2);
    expect(port.plans.some(isClick)).toBe(false);
  });

  it("sends once per prepared pane and retries only failed panes", async () => {
    const port = successfulPort();
    let claudeClicks = 0;
    const sent = new Set<string>();
    port.handler = async (plan) => {
      if (isClick(plan)) sent.add(plan.nodeId);
      if (isExtract(plan)) {
        const selector = plan.steps[0].selectors[0];
        const isResponse = selector.includes("assistant") || selector.includes("streaming");
        return {
          nodeId: plan.nodeId,
          completedSteps: 1,
          output: isResponse
            ? sent.has(plan.nodeId) ? "new answer" : "old"
            : "hello",
        };
      }
      if (isClick(plan) && plan.nodeId.includes("claude")) {
        claudeClicks += 1;
        if (claudeClicks === 1) {
          throw Object.assign(new Error("missing"), { code: "webview-selector-missing" });
        }
      }
      return { nodeId: plan.nodeId, completedSteps: plan.steps.length };
    };
    const transaction = new BroadcastTransaction(port, {
      tokenFactory: () => "txn-1",
    });
    await transaction.prepare("hello", targets);
    await transaction.confirmSend();

    expect(transaction.snapshot().phase).toBe("partial");
    expect(transaction.snapshot().panes[targets[0].paneId].phase).toBe("collected");
    expect(transaction.snapshot().panes[targets[1].paneId].phase).toBe("send-failed");

    await transaction.retryFailed([targets[1].paneId]);

    const clicks = port.plans.filter(isClick);
    expect(clicks.filter((plan) => plan.nodeId === targets[0].paneId)).toHaveLength(1);
    expect(clicks.filter((plan) => plan.nodeId === targets[1].paneId)).toHaveLength(2);
    expect(transaction.snapshot().phase).toBe("completed");
    expect(transaction.snapshot().panes[targets[0].paneId].phase).toBe("collected");
    expect(transaction.snapshot().panes[targets[1].paneId].phase).toBe("collected");
  });

  it("aborts pending work and ignores late results after cancellation", async () => {
    let resolvePending: ((result: WebViewAutomationResult) => void) | undefined;
    const port = new FakePort((plan) => new Promise((resolve, reject) => {
      resolvePending = resolve;
      plan.signal?.addEventListener(
        "abort",
        () => reject(Object.assign(new Error("aborted"), { code: "aborted" })),
        { once: true },
      );
    }));
    const transaction = new BroadcastTransaction(port, {
      tokenFactory: () => "txn-1",
    });
    const preparing = transaction.prepare("hello", [targets[0]]);
    await Promise.resolve();

    await transaction.cancel();
    resolvePending?.({ nodeId: targets[0].paneId, completedSteps: 1, output: "late" });
    await expect(preparing).rejects.toThrow("prepare-failed");

    expect(transaction.snapshot().phase).toBe("editing");
    expect(transaction.snapshot().preparedPrompt).toBeUndefined();
  });
});
