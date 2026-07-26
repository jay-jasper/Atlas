import { providerById } from "../providers/catalog.js";
import type {
  ProviderDefinition,
  ProviderFeaturePlan,
  ProviderFeatureStep,
} from "../providers/schema.js";
import type { PaneTarget } from "../state/model.js";
import type { BroadcastMode } from "../workflows/modes.js";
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

function featureDefinition(
  provider: ProviderDefinition,
  mode: BroadcastMode,
): ProviderFeaturePlan {
  if (mode === "normal") {
    throw new Error("mode-does-not-require-activation:normal");
  }
  const definition = provider[mode];
  if (!definition) throw new Error(`unsupported-mode:${provider.id}:${mode}`);
  return definition;
}

function automationFeatureStep(
  step: ProviderFeatureStep,
): WebViewAutomationStep {
  return {
    kind: step.hover ? "hover" : "click",
    selectors: step.selectors,
    matchPolicy: "firstVisible",
    ...(step.texts ? { texts: step.texts } : {}),
    ...(step.excludeTexts ? { excludeTexts: step.excludeTexts } : {}),
    ...(step.exactText !== undefined ? { exactText: step.exactText } : {}),
    ...(step.optional !== undefined ? { optional: step.optional } : {}),
    ...(step.delayMs !== undefined ? { delayMs: step.delayMs } : {}),
  };
}

export function enableModePlan(
  target: PaneTarget,
  mode: BroadcastMode,
  signal?: AbortSignal,
): WebViewAutomationPlan {
  const provider = providerById(target.providerId);
  return plan(
    target,
    featureDefinition(provider, mode).enable.map(automationFeatureStep),
    signal,
  );
}

export function cancelModePlan(
  target: PaneTarget,
  mode: BroadcastMode,
): WebViewAutomationPlan {
  const provider = providerById(target.providerId);
  return plan(
    target,
    featureDefinition(provider, mode).cancel.map(automationFeatureStep),
  );
}

export function uploadPlan(
  target: PaneTarget,
  fileHandle: string,
  signal?: AbortSignal,
): WebViewAutomationPlan {
  const provider = providerById(target.providerId);
  return plan(target, [{
    kind: "uploadFile",
    selectors: provider.uploadSelectors,
    matchPolicy: "firstVisible",
    fileHandle,
  }], signal);
}

export function downloadImagePlan(
  target: PaneTarget,
  suggestedName: string,
  signal?: AbortSignal,
): WebViewAutomationPlan {
  const provider = providerById(target.providerId);
  const definition = provider.imageDownload;
  if (!definition) throw new Error(`unsupported-image-download:${provider.id}`);
  return plan(target, [
    ...definition.steps.map(automationFeatureStep),
    {
      kind: "downloadImage",
      selectors: definition.imageSelectors,
      matchPolicy: "lastVisible",
      suggestedName,
    },
  ], signal);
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
