import { describe, expect, it } from "vitest";
import {
  DEFAULT_PREFERENCES,
  loadPreferences,
  loadQuickProvider,
  repairPreferences,
  repairQuickProvider,
  savePreferences,
  saveQuickProvider,
  type PreferencesStorage,
} from "../src/state/preferences.js";

class MemoryStorage implements PreferencesStorage {
  value: unknown;

  async getItem<T>(): Promise<T | undefined> {
    return this.value as T | undefined;
  }

  async setItem(_key: string, value: unknown): Promise<void> {
    this.value = value;
  }
}

describe("MultiChat preferences", () => {
  it("uses the approved first-run defaults", () => {
    expect(repairPreferences(undefined)).toEqual({
      schemaVersion: 1,
      slotCount: 3,
      providerIds: ["chatgpt", "gemini", "grok"],
    });
    expect(DEFAULT_PREFERENCES.providerIds).toEqual(["chatgpt", "gemini", "grok"]);
  });

  it("restores a valid unique one-to-four provider selection", () => {
    expect(repairPreferences({
      schemaVersion: 1,
      slotCount: 2,
      providerIds: ["claude", "qwen"],
    })).toEqual({
      schemaVersion: 1,
      slotCount: 2,
      providerIds: ["claude", "qwen"],
    });
  });

  it("repairs invalid, duplicate, short, and oversized selections deterministically", () => {
    expect(repairPreferences({
      schemaVersion: 1,
      slotCount: 4,
      providerIds: ["chatgpt", "unknown", "chatgpt", "claude", "qwen"],
    })).toEqual({
      schemaVersion: 1,
      slotCount: 4,
      providerIds: ["chatgpt", "claude", "gemini", "grok"],
    });
    expect(repairPreferences({
      schemaVersion: 99,
      slotCount: 9,
      providerIds: ["qwen"],
    })).toEqual(DEFAULT_PREFERENCES);
  });

  it("loads repaired values and saves only canonical values", async () => {
    const storage = new MemoryStorage();
    storage.value = {
      schemaVersion: 1,
      slotCount: 2,
      providerIds: ["claude", "claude"],
    };

    await expect(loadPreferences(storage)).resolves.toEqual({
      schemaVersion: 1,
      slotCount: 2,
      providerIds: ["claude", "chatgpt"],
    });
    await savePreferences({
      schemaVersion: 1,
      slotCount: 1,
      providerIds: ["kimi", "grok"],
    }, storage);
    expect(storage.value).toEqual({
      schemaVersion: 1,
      slotCount: 1,
      providerIds: ["kimi"],
    });
  });

  it("repairs and persists the compact command provider", async () => {
    const storage = new MemoryStorage();
    expect(repairQuickProvider(undefined)).toBe("chatgpt");
    expect(repairQuickProvider("unknown")).toBe("chatgpt");
    expect(repairQuickProvider("claude")).toBe("claude");

    storage.value = "not-installed";
    await expect(loadQuickProvider(storage)).resolves.toBe("chatgpt");
    await saveQuickProvider("kimi", storage);
    expect(storage.value).toBe("kimi");
  });
});
