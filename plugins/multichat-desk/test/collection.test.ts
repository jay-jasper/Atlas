import { describe, expect, it } from "vitest";
import {
  collectPane,
  type CollectionPhase,
} from "../src/automation/collection.js";
import type {
  AutomationPort,
} from "../src/automation/transaction.js";
import type {
  WebViewAutomationPlan,
  WebViewAutomationResult,
} from "../src/automation/plans.js";
import type { PaneTarget } from "../src/state/model.js";

const target: PaneTarget = {
  paneId: "slot-0-chatgpt",
  providerId: "chatgpt",
  selectorVersion: 17,
};

class CollectionPort implements AutomationPort {
  readonly plans: WebViewAutomationPlan[] = [];
  now = 0;

  constructor(
    private readonly outputs: Array<string | Error>,
  ) {}

  async run(plan: WebViewAutomationPlan): Promise<WebViewAutomationResult> {
    this.plans.push(plan);
    if (plan.steps[0].kind === "waitForStableContent") {
      return { nodeId: plan.nodeId, completedSteps: 1 };
    }
    const value = this.outputs.shift() ?? "";
    if (value instanceof Error) throw value;
    return { nodeId: plan.nodeId, completedSteps: 1, output: value };
  }

  async delay(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw Object.assign(new Error("aborted"), { code: "aborted" });
    this.now += ms;
  }
}

describe("response collection", () => {
  it("ignores old and empty content before collecting a changed stable answer", async () => {
    const port = new CollectionPort([
      "old answer",
      "old answer",
      "",
      "new partial",
      "new final",
    ]);
    const phases: CollectionPhase[] = [];

    await expect(collectPane(
      port,
      target,
      "old answer",
      new AbortController().signal,
      (phase) => phases.push(phase),
      { now: () => port.now, budgetMs: 5_000, pollMs: 250 },
    )).resolves.toBe("new final");

    expect(phases).toEqual(["generating", "stable"]);
    expect(port.plans.some(
      (plan) => plan.steps[0].kind === "waitForStableContent",
    )).toBe(true);
  });

  it("times out without resending and supports a fresh waiting budget", async () => {
    const first = new CollectionPort(["old", "old", "old", "old", "old"]);
    await expect(collectPane(
      first,
      target,
      "old",
      new AbortController().signal,
      () => {},
      { now: () => first.now, budgetMs: 500, pollMs: 250 },
    )).rejects.toMatchObject({ code: "collection-timeout" });
    expect(first.plans.every(
      (plan) => plan.steps.every((step) => step.kind !== "click"),
    )).toBe(true);

    const continued = new CollectionPort(["new partial", "new final"]);
    await expect(collectPane(
      continued,
      target,
      "old",
      new AbortController().signal,
      () => {},
      { now: () => continued.now, budgetMs: 500, pollMs: 250 },
    )).resolves.toBe("new final");
  });

  it("keeps pane failures independent and propagates bounded-output errors", async () => {
    const oversized = Object.assign(new Error("too large"), {
      code: "webview-output-too-large",
    });
    const port = new CollectionPort([oversized]);

    await expect(collectPane(
      port,
      target,
      "",
      new AbortController().signal,
      () => {},
      { now: () => port.now },
    )).rejects.toMatchObject({ code: "webview-output-too-large" });
  });

  it("honors cancellation", async () => {
    const controller = new AbortController();
    const port = new CollectionPort(["old"]);
    controller.abort();

    await expect(collectPane(
      port,
      target,
      "old",
      controller.signal,
      () => {},
      { now: () => port.now },
    )).rejects.toMatchObject({ code: "aborted" });
  });
});
