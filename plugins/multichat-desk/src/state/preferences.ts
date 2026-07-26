import { PROVIDERS } from "../providers/catalog.js";
import {
  PROVIDER_IDS,
  type ProviderId,
} from "../providers/schema.js";

const PREFERENCES_KEY = "multichat.preferences.v1";
const QUICK_PROVIDER_KEY = "multichat.quick.provider.v1";
const knownProviders = new Set<string>(PROVIDER_IDS);

export interface PreferencesV1 {
  readonly schemaVersion: 1;
  readonly slotCount: 1 | 2 | 3 | 4;
  readonly providerIds: readonly ProviderId[];
}

export interface PreferencesStorage {
  getItem<T>(key: string): Promise<T | undefined>;
  setItem(key: string, value: unknown): Promise<void>;
}

export const DEFAULT_PREFERENCES: PreferencesV1 = Object.freeze({
  schemaVersion: 1,
  slotCount: 3,
  providerIds: Object.freeze(["chatgpt", "gemini", "grok"] as ProviderId[]),
});

function isSlotCount(value: unknown): value is 1 | 2 | 3 | 4 {
  return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 4;
}

export function repairPreferences(value: unknown): PreferencesV1 {
  if (
    !value
    || typeof value !== "object"
    || (value as { schemaVersion?: unknown }).schemaVersion !== 1
    || !isSlotCount((value as { slotCount?: unknown }).slotCount)
    || !Array.isArray((value as { providerIds?: unknown }).providerIds)
  ) {
    return DEFAULT_PREFERENCES;
  }

  const candidate = value as {
    slotCount: 1 | 2 | 3 | 4;
    providerIds: unknown[];
  };
  const selected: ProviderId[] = [];
  for (const id of candidate.providerIds.slice(0, candidate.slotCount)) {
    if (
      typeof id === "string"
      && knownProviders.has(id)
      && !selected.includes(id as ProviderId)
    ) {
      selected.push(id as ProviderId);
    }
  }
  for (const provider of PROVIDERS) {
    if (selected.length >= candidate.slotCount) break;
    if (!selected.includes(provider.id)) selected.push(provider.id);
  }

  return {
    schemaVersion: 1,
    slotCount: candidate.slotCount,
    providerIds: selected,
  };
}

export async function loadPreferences(
  storage: PreferencesStorage,
): Promise<PreferencesV1> {
  return repairPreferences(await storage.getItem<unknown>(PREFERENCES_KEY));
}

export async function savePreferences(
  value: PreferencesV1,
  storage: PreferencesStorage,
): Promise<void> {
  await storage.setItem(PREFERENCES_KEY, repairPreferences(value));
}

export function repairQuickProvider(value: unknown): ProviderId {
  return typeof value === "string" && knownProviders.has(value)
    ? value as ProviderId
    : DEFAULT_PREFERENCES.providerIds[0]!;
}

export async function loadQuickProvider(
  storage: PreferencesStorage,
): Promise<ProviderId> {
  return repairQuickProvider(await storage.getItem<unknown>(QUICK_PROVIDER_KEY));
}

export async function saveQuickProvider(
  value: ProviderId,
  storage: PreferencesStorage,
): Promise<void> {
  await storage.setItem(QUICK_PROVIDER_KEY, repairQuickProvider(value));
}
