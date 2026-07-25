import { providerById } from "../providers/catalog.js";
import type { PaneTarget } from "../state/model.js";
import type {
  WebViewAutomationPlan,
  WebViewAutomationResult,
  WebViewAutomationStep,
} from "@atlas/api";

export type {
  WebViewAutomationPlan,
  WebViewAutomationResult,
  WebViewAutomationStep,
} from "@atlas/api";

function plan(
  target: PaneTarget,
  steps: readonly WebViewAutomationStep[],
  signal?: AbortSignal,
): WebViewAutomationPlan {
  return {
    nodeId: target.paneId,
    expectedHost: providerById(target.providerId).expectedHost,
    timeoutMs: 15_000,
    signal,
    steps,
  };
}

export function inputPlan(
  target: PaneTarget,
  value: string,
  signal?: AbortSignal,
): WebViewAutomationPlan {
  const provider = providerById(target.providerId);
  return plan(target, [
    {
      kind: "wait",
      selectors: provider.inputSelectors,
      matchPolicy: "firstVisible",
    },
    {
      kind: "replaceText",
      selectors: provider.inputSelectors,
      matchPolicy: "firstVisible",
      value,
    },
  ], signal);
}

export function clearInputPlan(target: PaneTarget): WebViewAutomationPlan {
  const provider = providerById(target.providerId);
  return plan(target, [{
    kind: "replaceText",
    selectors: provider.inputSelectors,
    matchPolicy: "firstVisible",
    value: "",
  }]);
}

export function inputValuePlan(
  target: PaneTarget,
  signal?: AbortSignal,
): WebViewAutomationPlan {
  const provider = providerById(target.providerId);
  return plan(target, [{
    kind: "extract",
    selectors: provider.inputSelectors,
    matchPolicy: "firstVisible",
    format: "text",
  }], signal);
}

export function baselinePlan(
  target: PaneTarget,
  signal?: AbortSignal,
): WebViewAutomationPlan {
  const provider = providerById(target.providerId);
  return plan(target, [{
    kind: "extract",
    selectors: provider.responseSelectors,
    matchPolicy: "lastVisible",
    format: "text",
  }], signal);
}

export function sendPlan(
  target: PaneTarget,
  signal?: AbortSignal,
): WebViewAutomationPlan {
  const provider = providerById(target.providerId);
  return plan(target, [
    {
      kind: "wait",
      selectors: provider.sendSelectors,
      matchPolicy: "firstVisible",
    },
    {
      kind: "click",
      selectors: provider.sendSelectors,
      matchPolicy: "firstVisible",
    },
  ], signal);
}
