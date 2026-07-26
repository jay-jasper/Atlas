import React, { useEffect, useRef, useState } from "react";
import {
  Action,
  Form,
  HStack,
  LocalStorage,
  Text,
  VStack,
  WebView,
  webview,
  type WebViewAutomationPlan,
  type WebViewAutomationResult,
} from "@atlas/api";
import {
  clearInputPlan,
  inputPlan,
  inputValuePlan,
} from "./automation/plans.js";
import {
  PROVIDERS,
  providerById,
} from "./providers/catalog.js";
import {
  PROVIDER_IDS,
  type ProviderId,
} from "./providers/schema.js";
import type { PaneTarget } from "./state/model.js";
import {
  loadQuickProvider,
  saveQuickProvider,
  type PreferencesStorage,
} from "./state/preferences.js";

const PENDING_DRAFT_KEY = "multichat.quick.pending-draft.v1";
const MAX_DRAFT_BYTES = 256 * 1024;
const INSERTION_DELAYS_MS = [0, 75, 200] as const;

interface QuickPendingDraft {
  readonly schemaVersion: 1;
  readonly draft: string;
  readonly fromProviderId: ProviderId;
  readonly toProviderId: ProviderId;
}

interface QuickStorage extends PreferencesStorage {
  removeItem(key: string): Promise<void>;
}

interface QuickAutomation {
  run(plan: WebViewAutomationPlan): Promise<WebViewAutomationResult>;
}

export interface QuickDependencies {
  readonly storage?: QuickStorage;
  readonly automation?: QuickAutomation;
  readonly delay?: (ms: number, signal: AbortSignal) => Promise<void>;
}

type QuickStatus = "loading" | "ready" | "switching" | "carrying" | "failed";

function target(providerId: ProviderId): PaneTarget {
  return {
    paneId: `quick-${providerId}`,
    providerId,
    selectorVersion: providerById(providerId).selectorVersion,
  };
}

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}

function repairPendingDraft(value: unknown): QuickPendingDraft | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (
    raw.schemaVersion !== 1
    || typeof raw.draft !== "string"
    || !raw.draft
    || utf8Length(raw.draft) > MAX_DRAFT_BYTES
    || typeof raw.fromProviderId !== "string"
    || typeof raw.toProviderId !== "string"
    || !PROVIDER_IDS.includes(raw.fromProviderId as ProviderId)
    || !PROVIDER_IDS.includes(raw.toProviderId as ProviderId)
    || raw.fromProviderId === raw.toProviderId
  ) {
    return undefined;
  }
  return {
    schemaVersion: 1,
    draft: raw.draft,
    fromProviderId: raw.fromProviderId as ProviderId,
    toProviderId: raw.toProviderId as ProviderId,
  };
}

function errorCode(error: unknown): string {
  if (
    error
    && typeof error === "object"
    && "code" in error
    && typeof error.code === "string"
  ) {
    return error.code;
  }
  return "quick-provider-switch-failed";
}

function defaultDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(Object.assign(new Error("aborted"), { code: "aborted" }));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(Object.assign(new Error("aborted"), { code: "aborted" }));
    }, { once: true });
  });
}

export default function Quick({
  dependencies = {},
}: {
  readonly dependencies?: QuickDependencies;
}) {
  const storage = dependencies.storage ?? LocalStorage;
  const automation = dependencies.automation ?? webview;
  const delay = dependencies.delay ?? defaultDelay;
  const [providerId, setProviderId] = useState<ProviderId>("chatgpt");
  const [status, setStatus] = useState<QuickStatus>("loading");
  const [pending, setPending] = useState<QuickPendingDraft>();
  const [lastError, setLastError] = useState<string>();
  const operationRef = useRef<AbortController | undefined>(undefined);
  const activeRef = useRef(true);

  useEffect(() => {
    activeRef.current = true;
    const controller = new AbortController();
    operationRef.current = controller;
    void Promise.all([
      loadQuickProvider(storage),
      storage.getItem<unknown>(PENDING_DRAFT_KEY),
    ]).then(([savedProvider, savedPending]) => {
      if (!activeRef.current || controller.signal.aborted) return;
      const repairedPending = repairPendingDraft(savedPending);
      const selected = repairedPending?.toProviderId ?? savedProvider;
      setProviderId(selected);
      setPending(repairedPending);
      setStatus(repairedPending ? "failed" : "ready");
      setLastError(repairedPending ? "quick-draft-pending" : undefined);
    }).catch((error) => {
      if (!activeRef.current || controller.signal.aborted) return;
      setStatus("failed");
      setLastError(errorCode(error));
    });
    return () => {
      activeRef.current = false;
      controller.abort();
      operationRef.current?.abort();
    };
  }, [storage]);

  async function insertPending(
    carry: QuickPendingDraft,
    controller: AbortController,
  ): Promise<void> {
    setStatus("carrying");
    setLastError(undefined);
    let lastFailure: unknown;
    for (const waitMs of INSERTION_DELAYS_MS) {
      try {
        if (waitMs > 0) await delay(waitMs, controller.signal);
        await automation.run(inputPlan(
          target(carry.toProviderId),
          carry.draft,
          controller.signal,
        ));
        if (controller.signal.aborted || !activeRef.current) return;
        await storage.removeItem(PENDING_DRAFT_KEY);
        setPending(undefined);
        setStatus("ready");
        if (!controller.signal.aborted) {
          await automation.run(clearInputPlan(target(carry.fromProviderId)))
            .catch(() => {});
        }
        return;
      } catch (error) {
        if (controller.signal.aborted || !activeRef.current) return;
        lastFailure = error;
      }
    }
    setStatus("failed");
    setLastError(errorCode(lastFailure));
  }

  async function changeProvider(nextProviderId: ProviderId): Promise<void> {
    if (
      nextProviderId === providerId
      || !PROVIDER_IDS.includes(nextProviderId)
      || status === "switching"
      || status === "carrying"
    ) {
      return;
    }
    operationRef.current?.abort();
    const controller = new AbortController();
    operationRef.current = controller;
    setStatus("switching");
    setLastError(undefined);
    try {
      const result = await automation.run(inputValuePlan(
        target(providerId),
        controller.signal,
      ));
      if (controller.signal.aborted || !activeRef.current) return;
      const draft = result.output ?? "";
      if (utf8Length(draft) > MAX_DRAFT_BYTES) {
        throw Object.assign(new Error("quick-draft-too-large"), {
          code: "quick-draft-too-large",
        });
      }
      if (!draft) {
        await saveQuickProvider(nextProviderId, storage);
        setProviderId(nextProviderId);
        setStatus("ready");
        return;
      }
      const carry: QuickPendingDraft = {
        schemaVersion: 1,
        draft,
        fromProviderId: providerId,
        toProviderId: nextProviderId,
      };
      await storage.setItem(PENDING_DRAFT_KEY, carry);
      setPending(carry);
      setProviderId(nextProviderId);
      await saveQuickProvider(nextProviderId, storage);
      if (controller.signal.aborted || !activeRef.current) return;
      await delay(0, controller.signal);
      await insertPending(carry, controller);
    } catch (error) {
      if (controller.signal.aborted || !activeRef.current) return;
      setStatus("failed");
      setLastError(errorCode(error));
    }
  }

  function retry(): void {
    if (!pending) return;
    operationRef.current?.abort();
    const controller = new AbortController();
    operationRef.current = controller;
    void insertPending(pending, controller);
  }

  const provider = providerById(providerId);
  return (
    <VStack id="multichat-quick">
      <HStack id="quick-toolbar">
        <Form.Dropdown
          id="quick-provider"
          title="Provider"
          value={providerId}
          options={(status === "ready"
            ? PROVIDERS
            : [provider]
          ).map(({ id, name }) => ({ value: id, title: name }))}
          onChange={status === "ready"
            ? (value) => {
              void changeProvider(value as ProviderId);
            }
            : undefined}
        />
        <Text id="quick-status" value={status} />
        {lastError && <Text id="quick-error" value={lastError} />}
        {pending && status === "failed" && (
          <Action
            id="retry-quick-carry"
            title="Retry"
            icon="arrow.clockwise"
            onAction={retry}
          />
        )}
      </HStack>
      <WebView
        id={`quick-${provider.id}`}
        url={provider.startUrl}
        allowedHosts={provider.allowedHosts}
        profile={provider.profile}
        persistent
      />
    </VStack>
  );
}
