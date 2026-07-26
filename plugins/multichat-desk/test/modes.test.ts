import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import {
  cancelModePlan,
  downloadImagePlan,
  enableModePlan,
  uploadPlan,
} from "../src/automation/plans.js";
import { PROVIDERS } from "../src/providers/catalog.js";
import {
  type ProviderDefinition,
  type ProviderFeatureStep,
  validateCatalog,
} from "../src/providers/schema.js";

const EXPECTED_RESEARCH = [
  "chatgpt",
  "perplexity",
  "chatglm",
  "gemini",
  "grok",
  "qwen",
  "doubao",
  "deepseek",
].sort();

const EXPECTED_IMAGE_GENERATION = [
  "chatgpt",
  "chatglm",
  "yiyan",
  "gemini",
  "grok",
  "qwen",
  "kimi",
  "doubao",
  "yuanbao",
].sort();

const EXPECTED_IMAGE_DOWNLOAD = [
  "chatgpt",
  "gemini",
  "doubao",
].sort();

function cloneCatalog(): ProviderDefinition[] {
  return structuredClone(PROVIDERS) as ProviderDefinition[];
}

function matchesText(element: Element, step: ProviderFeatureStep): boolean {
  const text = (element.textContent ?? "").trim().toLocaleLowerCase();
  const included = !step.texts || step.texts.some((candidate) => {
    const normalized = candidate.toLocaleLowerCase();
    return step.exactText ? text === normalized : text.includes(normalized);
  });
  const words: string[] = [...(text.match(/[\p{L}\p{N}]+/gu) ?? [])];
  const excluded = step.excludeTexts?.some((candidate) => {
    const normalized = candidate.toLocaleLowerCase();
    return /^[a-z0-9 ]+$/.test(normalized)
      ? words.includes(normalized)
      : text.includes(normalized);
  }) ?? false;
  return included && !excluded;
}

function findStepTarget(document: Document, step: ProviderFeatureStep): Element | undefined {
  for (const selector of step.selectors) {
    const target = [...document.querySelectorAll(selector)]
      .find((element) => matchesText(element, step));
    if (target) return target;
  }
  return undefined;
}

describe("MultiChat advanced provider contracts", () => {
  it("builds declarative mode, upload, and image download plans", () => {
    const target = {
      paneId: "slot-0-chatgpt",
      providerId: "chatgpt" as const,
      selectorVersion: 17,
    };
    const enabled = enableModePlan(target, "deepResearch");
    expect(enabled.steps[0]).toMatchObject({
      kind: "click",
      delayMs: 1000,
    });
    expect(enabled.steps[1]).toMatchObject({
      kind: "click",
      texts: ["Deep Research", "深度研究"],
      excludeTexts: ["Search", "搜索"],
    });
    expect(cancelModePlan(target, "deepResearch").steps[0].kind).toBe("click");

    const upload = uploadPlan(
      target,
      "11111111-1111-4111-8111-111111111111",
    );
    expect(upload.steps).toEqual([expect.objectContaining({
      kind: "uploadFile",
      fileHandle: "11111111-1111-4111-8111-111111111111",
    })]);

    const download = downloadImagePlan(target, "atlas-image.png");
    expect(download.steps.at(-1)).toMatchObject({
      kind: "downloadImage",
      suggestedName: "atlas-image.png",
    });
  });

  it("rejects unsupported provider feature plans before automation", () => {
    const claude = {
      paneId: "slot-1-claude",
      providerId: "claude" as const,
      selectorVersion: 17,
    };
    expect(() => enableModePlan(claude, "deepResearch"))
      .toThrow("unsupported-mode:claude:deepResearch");
    expect(() => downloadImagePlan(claude, "image.png"))
      .toThrow("unsupported-image-download:claude");
  });

  it("matches the pinned upstream feature coverage", () => {
    expect(PROVIDERS.filter((provider) => provider.deepResearch).map(({ id }) => id).sort())
      .toEqual(EXPECTED_RESEARCH);
    expect(PROVIDERS.filter((provider) => provider.imageGeneration).map(({ id }) => id).sort())
      .toEqual(EXPECTED_IMAGE_GENERATION);
    expect(PROVIDERS.filter((provider) => provider.imageDownload).map(({ id }) => id).sort())
      .toEqual(EXPECTED_IMAGE_DOWNLOAD);
  });

  it("provides a bounded upload target contract for every provider", () => {
    for (const provider of PROVIDERS) {
      expect(provider.uploadSelectors.length).toBeGreaterThan(0);
      expect(provider.uploadSelectors.length).toBeLessThanOrEqual(16);
      expect(provider.uploadSelectors).toContain('input[type="file"]');
    }
  });

  it("keeps all advanced steps declarative and bounded", () => {
    expect(validateCatalog(PROVIDERS)).toBe(PROVIDERS);
    for (const provider of PROVIDERS) {
      for (const plan of [provider.deepResearch, provider.imageGeneration]) {
        if (!plan) continue;
        expect(plan.enable.length).toBeGreaterThan(0);
        expect(plan.enable.length).toBeLessThanOrEqual(8);
        expect(plan.cancel.length).toBeGreaterThan(0);
        expect(plan.cancel.length).toBeLessThanOrEqual(8);
      }
      if (provider.imageDownload) {
        expect(provider.imageDownload.steps.length).toBeLessThanOrEqual(8);
        expect(provider.imageDownload.imageSelectors.length).toBeGreaterThan(0);
      }
    }
  });

  it("matches ordered contracts against minimal provider fixtures", () => {
    for (const provider of PROVIDERS) {
      const html = readFileSync(
        new URL(`fixtures/${provider.id}/input-ready.html`, import.meta.url),
        "utf8",
      );
      const { document } = parseHTML(html);
      expect(document.querySelector(provider.uploadSelectors[0]), provider.id).not.toBeNull();

      for (const [feature, plan] of [
        ["deepResearch", provider.deepResearch],
        ["imageGeneration", provider.imageGeneration],
      ] as const) {
        if (!plan) continue;
        const first = findStepTarget(document, plan.enable[0]);
        expect(first, `${provider.id}:${feature}`).toBeDefined();
        expect(first?.getAttribute("data-feature")?.split(" ")).toContain(feature);
        for (const step of [...plan.enable, ...plan.cancel]) {
          if (!step.optional) {
            expect(findStepTarget(document, step), `${provider.id}:${feature}`).toBeDefined();
          }
        }
      }

      if (provider.imageDownload) {
        const first = provider.imageDownload.steps[0]
          ? findStepTarget(document, provider.imageDownload.steps[0])
          : document.querySelector(provider.imageDownload.imageSelectors[0]);
        expect(first, `${provider.id}:imageDownload`).toBeDefined();
        expect(first?.getAttribute("data-feature")?.split(" ")).toContain("imageDownload");
      }
    }
  });

  it.each([
    ["missing-upload-selectors", (catalog: ProviderDefinition[]) => {
      catalog[0] = { ...catalog[0], uploadSelectors: [] };
    }],
    ["unbounded-feature-steps", (catalog: ProviderDefinition[]) => {
      const step = { selectors: ["button"], texts: ["Research"] };
      catalog[0] = {
        ...catalog[0],
        deepResearch: { enable: Array.from({ length: 9 }, () => step), cancel: [step] },
      };
    }],
    ["unbounded-feature-delay", (catalog: ProviderDefinition[]) => {
      catalog[0] = {
        ...catalog[0],
        deepResearch: {
          enable: [{ selectors: ["button"], delayMs: 2_001 }],
          cancel: [{ selectors: ["button"] }],
        },
      };
    }],
    ["empty-feature-text", (catalog: ProviderDefinition[]) => {
      catalog[0] = {
        ...catalog[0],
        imageGeneration: {
          enable: [{ selectors: ["button"], texts: [""] }],
          cancel: [{ selectors: ["button"] }],
        },
      };
    }],
    ["executable-feature-field", (catalog: ProviderDefinition[]) => {
      catalog[0] = {
        ...catalog[0],
        deepResearch: {
          enable: [{
            selectors: ["button"],
            regex: "Research",
          } as never],
          cancel: [{ selectors: ["button"] }],
        },
      };
    }],
  ])("rejects %s", (_name, mutate) => {
    const catalog = cloneCatalog();
    mutate(catalog);
    expect(() => validateCatalog(catalog)).toThrow();
  });
});
