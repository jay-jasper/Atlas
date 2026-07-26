import { describe, expect, it } from "vitest";
import { PROVIDERS } from "../src/providers/catalog.js";
import {
  type ProviderDefinition,
  validateCatalog,
} from "../src/providers/schema.js";

describe("MultiChat provider catalog", () => {
  it("contains thirteen unique selector-v17 providers", () => {
    expect(PROVIDERS).toHaveLength(13);
    expect(validateCatalog(PROVIDERS)).toBe(PROVIDERS);
    expect(new Set(PROVIDERS.map((provider) => provider.id)).size).toBe(13);
    expect(new Set(PROVIDERS.map((provider) => provider.profile)).size).toBe(13);

    for (const provider of PROVIDERS) {
      expect(provider.startUrl.startsWith("https://")).toBe(true);
      expect(provider.inputSelectors.length).toBeGreaterThan(0);
      expect(provider.uploadSelectors.length).toBeGreaterThan(0);
      expect(provider.sendSelectors.length).toBeGreaterThan(0);
      expect(provider.responseSelectors.length).toBeGreaterThan(0);
      expect(provider.selectorVersion).toBe(17);
    }
  });

  it.each([
    ["duplicate-id", (catalog: ProviderDefinition[]) => {
      catalog[1] = { ...catalog[1], id: catalog[0].id };
    }],
    ["duplicate-profile", (catalog: ProviderDefinition[]) => {
      catalog[1] = { ...catalog[1], profile: catalog[0].profile };
    }],
    ["insecure-url", (catalog: ProviderDefinition[]) => {
      catalog[0] = { ...catalog[0], startUrl: "http://chatgpt.com/" };
    }],
    ["host-outside-allowlist", (catalog: ProviderDefinition[]) => {
      catalog[0] = { ...catalog[0], startUrl: "https://evil.example/" };
    }],
    ["empty-selectors", (catalog: ProviderDefinition[]) => {
      catalog[0] = { ...catalog[0], inputSelectors: [] };
    }],
    ["too-many-selectors", (catalog: ProviderDefinition[]) => {
      catalog[0] = {
        ...catalog[0],
        sendSelectors: Array.from({ length: 17 }, (_, index) => `button:nth-child(${index + 1})`),
      };
    }],
    ["empty-selector", (catalog: ProviderDefinition[]) => {
      catalog[0] = { ...catalog[0], responseSelectors: [""] };
    }],
    ["invalid-timing", (catalog: ProviderDefinition[]) => {
      catalog[0] = { ...catalog[0], settleMs: 0 };
    }],
  ])("rejects %s", (_name, mutate) => {
    const catalog = PROVIDERS.map((provider) => ({
      ...provider,
      allowedHosts: [...provider.allowedHosts],
      inputSelectors: [...provider.inputSelectors],
      uploadSelectors: [...provider.uploadSelectors],
      sendSelectors: [...provider.sendSelectors],
      responseSelectors: [...provider.responseSelectors],
    })) as ProviderDefinition[];
    mutate(catalog);
    expect(() => validateCatalog(catalog)).toThrow();
  });
});
