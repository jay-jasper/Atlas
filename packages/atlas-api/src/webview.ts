import { AtlasApiError } from "./errors.js";
import { host } from "./host.js";

export type SelectorMatch = "firstVisible" | "lastVisible";
export type ExtractionFormat = "text" | "sanitizedHtml";

export interface FilteredElementStep {
  selectors: readonly string[];
  texts?: readonly string[];
  excludeTexts?: readonly string[];
  exactText?: boolean;
  optional?: boolean;
  delayMs?: number;
  matchPolicy?: SelectorMatch;
}

export type WebViewAutomationStep =
  | { kind: "wait"; selectors: readonly string[]; matchPolicy?: SelectorMatch }
  | {
    kind: "replaceText";
    selectors: readonly string[];
    value: string;
    matchPolicy?: SelectorMatch;
  }
  | ({ kind: "click" } & FilteredElementStep)
  | ({ kind: "hover" } & FilteredElementStep)
  | {
    kind: "waitForStableContent";
    selectors: readonly string[];
    stableMs: number;
    matchPolicy?: SelectorMatch;
  }
  | {
    kind: "extract";
    selectors: readonly string[];
    format: ExtractionFormat;
    matchPolicy?: SelectorMatch;
  }
  | {
    kind: "uploadFile";
    selectors: readonly string[];
    fileHandle: string;
    matchPolicy?: SelectorMatch;
  }
  | {
    kind: "downloadImage";
    selectors: readonly string[];
    suggestedName: string;
    matchPolicy?: SelectorMatch;
  };

export interface WebViewAutomationPlan {
  nodeId: string;
  expectedHost: string;
  timeoutMs: number;
  steps: readonly WebViewAutomationStep[];
  signal?: AbortSignal;
}

export interface WebViewAutomationResult {
  nodeId: string;
  completedSteps: number;
  output?: string;
}

function utf8Length(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit < 0x80) {
      bytes += 1;
    } else if (codeUnit < 0x800) {
      bytes += 2;
    } else if (
      codeUnit >= 0xd800
      && codeUnit <= 0xdbff
      && index + 1 < value.length
      && value.charCodeAt(index + 1) >= 0xdc00
      && value.charCodeAt(index + 1) <= 0xdfff
    ) {
      bytes += 4;
      index += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function invalid(message: string): never {
  throw new AtlasApiError("invalid-argument", message);
}

function validate(plan: WebViewAutomationPlan): void {
  if (!plan.nodeId.trim()) invalid("nodeId is required");
  if (!plan.expectedHost.trim() || plan.expectedHost.includes("://")) {
    invalid("expectedHost must be a host");
  }
  if (!Number.isInteger(plan.timeoutMs) || plan.timeoutMs < 1 || plan.timeoutMs > 30_000) {
    invalid("timeoutMs is out of range");
  }
  if (plan.steps.length < 1 || plan.steps.length > 32) {
    invalid("steps must contain 1 through 32 items");
  }

  for (const step of plan.steps) {
    if (step.selectors.length < 1 || step.selectors.length > 16) {
      invalid("selectors must contain 1 through 16 items");
    }
    if (
      step.selectors.some(
        (selector) => !selector.trim() || utf8Length(selector) > 2_048,
      )
    ) {
      invalid("selector is empty or too long");
    }
    if (step.kind === "replaceText" && utf8Length(step.value) > 256 * 1_024) {
      invalid("replacement value is too long");
    }
    if (
      step.kind === "waitForStableContent"
      && (!Number.isInteger(step.stableMs) || step.stableMs < 1 || step.stableMs > 10_000)
    ) {
      invalid("stableMs is out of range");
    }
    if (step.kind === "click" || step.kind === "hover") {
      for (const filters of [step.texts ?? [], step.excludeTexts ?? []]) {
        if (
          filters.length > 16
          || filters.some((text) => typeof text !== "string" || !text.trim() || utf8Length(text) > 512)
        ) {
          invalid("text filters are empty, too long, or too numerous");
        }
      }
      if (
        step.delayMs !== undefined
        && (!Number.isInteger(step.delayMs) || step.delayMs < 0 || step.delayMs > 2_000)
      ) {
        invalid("delayMs is out of range");
      }
    }
    if (
      step.kind === "uploadFile"
      && (
        typeof step.fileHandle !== "string"
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          step.fileHandle,
        )
      )
    ) {
      invalid("fileHandle must be an opaque UUID");
    }
    if (step.kind === "downloadImage") {
      const name = step.suggestedName;
      if (
        typeof name !== "string"
        || !name.trim()
        || name !== name.trim()
        || name.includes("/")
        || name.includes("\\")
        || utf8Length(name) > 255
        || !/\.(?:png|jpe?g|gif|webp)$/i.test(name)
      ) {
        invalid("suggestedName must be a safe raster image file name");
      }
    }
  }
}

export const webview = {
  async run(plan: WebViewAutomationPlan): Promise<WebViewAutomationResult> {
    validate(plan);
    const { signal, ...request } = plan;
    return host.request<WebViewAutomationResult>(
      "ui.webview.automation",
      {
        resource: plan.expectedHost,
        ...request,
        steps: plan.steps.map((step) => ({
          ...step,
          selectors: [...step.selectors],
          ...("texts" in step && step.texts ? { texts: [...step.texts] } : {}),
          ...("excludeTexts" in step && step.excludeTexts
            ? { excludeTexts: [...step.excludeTexts] }
            : {}),
          matchPolicy: step.matchPolicy ?? "firstVisible",
        })),
      },
      signal,
    );
  },
};
