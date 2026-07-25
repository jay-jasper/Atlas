export const PROVIDER_IDS = [
  "chatgpt",
  "claude",
  "gemini",
  "grok",
  "perplexity",
  "deepseek",
  "qwen",
  "kimi",
  "doubao",
  "yuanbao",
  "chatglm",
  "yiyan",
  "arena",
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export interface ProviderDefinition {
  readonly id: ProviderId;
  readonly name: string;
  readonly startUrl: string;
  readonly expectedHost: string;
  readonly allowedHosts: readonly string[];
  readonly profile: string;
  readonly inputSelectors: readonly string[];
  readonly sendSelectors: readonly string[];
  readonly responseSelectors: readonly string[];
  readonly settleMs: number;
  readonly postFillDelayMs: number;
  readonly selectorVersion: number;
}

const providerIds = new Set<string>(PROVIDER_IDS);

function utf8Length(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit < 0x80) bytes += 1;
    else if (codeUnit < 0x800) bytes += 2;
    else if (
      codeUnit >= 0xd800
      && codeUnit <= 0xdbff
      && index + 1 < value.length
      && value.charCodeAt(index + 1) >= 0xdc00
      && value.charCodeAt(index + 1) <= 0xdfff
    ) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

function normalizedHost(value: string): string | undefined {
  const normalized = value.trim().replace(/\.$/, "").toLowerCase();
  if (
    !normalized
    || normalized.includes(":")
    || normalized.includes("/")
    || normalized.includes("@")
    || !/^[a-z0-9.-]+$/.test(normalized)
    || normalized.startsWith(".")
    || normalized.endsWith(".")
  ) {
    return undefined;
  }
  return normalized;
}

function httpsHost(value: string): string | undefined {
  const match = /^https:\/\/([^/?#]+)(?:[/?#]|$)/i.exec(value);
  if (!match || match[1].includes("@") || match[1].includes(":")) return undefined;
  return normalizedHost(match[1]);
}

function hostWithin(candidate: string, allowed: string): boolean {
  return candidate === allowed || candidate.endsWith(`.${allowed}`);
}

function validateSelectors(provider: ProviderDefinition, selectors: readonly string[]): void {
  if (
    selectors.length < 1
    || selectors.length > 16
    || selectors.some((selector) => !selector.trim() || utf8Length(selector) > 2_048)
  ) {
    throw new Error(`provider-selectors:${provider.id}`);
  }
}

export function validateCatalog(
  definitions: readonly ProviderDefinition[],
): readonly ProviderDefinition[] {
  if (definitions.length !== PROVIDER_IDS.length) throw new Error("provider-count");

  const ids = new Set<string>();
  const profiles = new Set<string>();
  for (const provider of definitions) {
    if (!providerIds.has(provider.id) || ids.has(provider.id)) {
      throw new Error(`provider-id:${provider.id}`);
    }
    ids.add(provider.id);
    if (!provider.profile.trim() || profiles.has(provider.profile)) {
      throw new Error(`provider-profile:${provider.id}`);
    }
    profiles.add(provider.profile);
    if (!provider.name.trim() || utf8Length(provider.name) > 128) {
      throw new Error(`provider-name:${provider.id}`);
    }

    const startHost = httpsHost(provider.startUrl);
    const expectedHost = normalizedHost(provider.expectedHost);
    const allowedHosts = provider.allowedHosts.map(normalizedHost);
    if (
      !startHost
      || !expectedHost
      || allowedHosts.length < 1
      || allowedHosts.some((host) => !host)
      || !hostWithin(startHost, expectedHost)
      || !allowedHosts.some((host) => host && hostWithin(expectedHost, host))
    ) {
      throw new Error(`provider-host:${provider.id}`);
    }

    validateSelectors(provider, provider.inputSelectors);
    validateSelectors(provider, provider.sendSelectors);
    validateSelectors(provider, provider.responseSelectors);
    if (
      provider.selectorVersion !== 17
      || !Number.isInteger(provider.settleMs)
      || provider.settleMs < 1
      || provider.settleMs > 10_000
      || !Number.isInteger(provider.postFillDelayMs)
      || provider.postFillDelayMs < 1
      || provider.postFillDelayMs > 5_000
    ) {
      throw new Error(`provider-timing:${provider.id}`);
    }
  }
  if (ids.size !== providerIds.size) throw new Error("provider-id-set");
  return definitions;
}
