import { providerById } from "../providers/catalog.js";
import type { PaneTarget } from "../state/model.js";
import type {
  WebViewAutomationPlan,
  WebViewAutomationResult,
} from "./plans.js";
import type { AutomationPort } from "./transaction.js";

export type CollectionPhase = "generating" | "stable";

export interface CollectionOptions {
  readonly now?: () => number;
  readonly budgetMs?: number;
  readonly pollMs?: number;
}

const DEFAULT_BUDGET_MS = 90_000;
const DEFAULT_POLL_MS = 500;

function automationError(code: string): Error {
  return Object.assign(new Error(code), { code });
}

function codeFrom(error: unknown): string | undefined {
  if (
    error
    && typeof error === "object"
    && "code" in error
    && typeof error.code === "string"
  ) {
    return error.code;
  }
  return undefined;
}

function normalized(value: string | undefined): string {
  return (value ?? "").replace(/\r\n?/g, "\n").trim();
}

function responsePlan(
  target: PaneTarget,
  signal: AbortSignal,
): WebViewAutomationPlan {
  const provider = providerById(target.providerId);
  return {
    nodeId: target.paneId,
    expectedHost: provider.expectedHost,
    timeoutMs: 15_000,
    signal,
    steps: [{
      kind: "extract",
      selectors: provider.responseSelectors,
      matchPolicy: "lastVisible",
      format: "text",
    }],
  };
}

function stablePlan(
  target: PaneTarget,
  signal: AbortSignal,
): WebViewAutomationPlan {
  const provider = providerById(target.providerId);
  return {
    nodeId: target.paneId,
    expectedHost: provider.expectedHost,
    timeoutMs: 15_000,
    signal,
    steps: [{
      kind: "waitForStableContent",
      selectors: provider.responseSelectors,
      matchPolicy: "lastVisible",
      stableMs: provider.settleMs,
    }],
  };
}

async function latestResponse(
  port: AutomationPort,
  target: PaneTarget,
  signal: AbortSignal,
): Promise<WebViewAutomationResult> {
  try {
    return await port.run(responsePlan(target, signal));
  } catch (error) {
    if (codeFrom(error) === "webview-selector-missing") {
      return { nodeId: target.paneId, completedSteps: 0, output: "" };
    }
    throw error;
  }
}

export async function collectPane(
  port: AutomationPort,
  target: PaneTarget,
  baseline: string,
  signal: AbortSignal,
  onPhase: (phase: CollectionPhase) => void,
  options: CollectionOptions = {},
): Promise<string> {
  const now = options.now ?? Date.now;
  const budgetMs = options.budgetMs ?? DEFAULT_BUDGET_MS;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const startedAt = now();
  const normalizedBaseline = normalized(baseline);

  if (signal.aborted) throw automationError("aborted");

  while (now() - startedAt < budgetMs) {
    if (signal.aborted) throw automationError("aborted");
    const candidate = normalized(
      (await latestResponse(port, target, signal)).output,
    );
    if (candidate && candidate !== normalizedBaseline) {
      onPhase("generating");
      await port.run(stablePlan(target, signal));
      onPhase("stable");
      const answer = normalized(
        (await latestResponse(port, target, signal)).output,
      );
      if (answer && answer !== normalizedBaseline) return answer;
    }
    await port.delay(pollMs, signal);
  }

  throw automationError("collection-timeout");
}
