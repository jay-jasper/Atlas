import React, { useEffect, useRef, useState } from "react";
import {
  Form,
  HStack,
  LocalStorage,
  VStack,
  webview,
} from "@atlas/api";
import { providerById } from "./providers/catalog.js";
import {
  PROVIDER_IDS,
  type ProviderId,
} from "./providers/schema.js";
import {
  type PaneTarget,
  type WorkspaceState,
} from "./state/model.js";
import {
  DEFAULT_PREFERENCES,
  loadPreferences,
  repairPreferences,
  savePreferences,
  type PreferencesStorage,
  type PreferencesV1,
} from "./state/preferences.js";
import {
  BroadcastTransaction,
  type AutomationPort,
} from "./automation/transaction.js";
import { Composer } from "./ui/Composer.js";
import { Pane } from "./ui/Pane.js";
import { PaneGrid } from "./ui/PaneGrid.js";
import { StatusBar } from "./ui/StatusBar.js";

export interface WorkspaceEngine {
  snapshot(): WorkspaceState;
  subscribe(listener: (state: WorkspaceState) => void): () => void;
  setDraft(draft: string): void;
  prepare(prompt: string, targets: readonly PaneTarget[]): Promise<void>;
  confirmSend(): Promise<void>;
  retryFailed(paneIds: readonly string[]): Promise<void>;
  continueWaiting(paneId: string): Promise<void>;
  cancel(): Promise<void>;
  dispose?(): void;
}

interface CoreWorkspaceProps {
  readonly engine: WorkspaceEngine;
  readonly preferences: PreferencesV1;
  readonly onPreferencesChange: (preferences: PreferencesV1) => void;
}

const LAYOUT_OPTIONS = [1, 2, 3, 4].map((count) => ({
  value: String(count),
  title: `${count} Pane${count === 1 ? "" : "s"}`,
}));

function run(action: () => Promise<void>): void {
  void action().catch(() => {});
}

function isProviderId(value: string): value is ProviderId {
  return PROVIDER_IDS.includes(value as ProviderId);
}

export function CoreWorkspace({
  engine,
  preferences,
  onPreferencesChange,
}: CoreWorkspaceProps) {
  const [state, setState] = useState(() => engine.snapshot());

  useEffect(() => engine.subscribe(setState), [engine]);

  const locked = state.phase !== "editing";
  const providerIds = preferences.providerIds.slice(0, preferences.slotCount);
  const targets = providerIds.map((providerId, slotIndex) => ({
    paneId: `slot-${slotIndex}-${providerId}`,
    providerId,
    selectorVersion: providerById(providerId).selectorVersion,
  }));

  function changeLayout(value: string): void {
    if (locked) return;
    const slotCount = Number(value);
    if (!Number.isInteger(slotCount) || slotCount < 1 || slotCount > 4) return;
    onPreferencesChange(repairPreferences({
      schemaVersion: 1,
      slotCount,
      providerIds,
    }));
  }

  function changeProvider(slotIndex: number, providerId: ProviderId): void {
    if (locked || !isProviderId(providerId)) return;
    const nextProviderIds = [...providerIds];
    nextProviderIds[slotIndex] = providerId;
    onPreferencesChange(repairPreferences({
      schemaVersion: 1,
      slotCount: preferences.slotCount,
      providerIds: nextProviderIds,
    }));
  }

  return (
    <VStack id="multichat-workspace">
      <HStack id="workspace-toolbar">
        <Form.Dropdown
          id="layout-count"
          title="Layout"
          value={String(preferences.slotCount)}
          options={locked
            ? [LAYOUT_OPTIONS[preferences.slotCount - 1]]
            : LAYOUT_OPTIONS}
          onChange={locked ? undefined : changeLayout}
        />
        <StatusBar state={state} />
      </HStack>
      <PaneGrid panes={providerIds.map((providerId, slotIndex) => {
        const provider = providerById(providerId);
        const paneId = `slot-${slotIndex}-${providerId}`;
        return (
          <Pane
            key={paneId}
            slotIndex={slotIndex}
            provider={provider}
            selectedProviderIds={providerIds}
            locked={locked}
            state={state.panes[paneId]}
            onProviderChange={(next) => changeProvider(slotIndex, next)}
            onRetry={(failedPaneId) => run(() => engine.retryFailed([failedPaneId]))}
            onContinue={(failedPaneId) => run(() => engine.continueWaiting(failedPaneId))}
          />
        );
      })} />
      <Composer
        phase={state.phase}
        prompt={state.draft}
        onPromptChange={(draft) => engine.setDraft(draft)}
        onPrepare={() => run(() => engine.prepare(state.draft, targets))}
        onConfirm={() => run(() => engine.confirmSend())}
        onCancel={() => run(() => engine.cancel())}
      />
    </VStack>
  );
}

function abortableDelay(
  ms: number,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(Object.assign(new Error("aborted"), { code: "aborted" }));
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const abort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error("aborted"), { code: "aborted" }));
    };
    timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

function createDefaultEngine(): WorkspaceEngine {
  const port: AutomationPort = {
    run: (plan) => webview.run(plan),
    delay: abortableDelay,
  };
  return new BroadcastTransaction(port, { pluginVersion: "0.2.0" });
}

export interface WorkspaceDependencies {
  readonly storage?: PreferencesStorage;
  readonly createEngine?: () => WorkspaceEngine;
}

export default function Workspace({
  dependencies = {},
}: {
  readonly dependencies?: WorkspaceDependencies;
}) {
  const storage = dependencies.storage ?? LocalStorage;
  const engineRef = useRef<WorkspaceEngine | undefined>(undefined);
  if (!engineRef.current) {
    engineRef.current = dependencies.createEngine?.() ?? createDefaultEngine();
  }
  const engine = engineRef.current;
  const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES);

  useEffect(() => {
    let active = true;
    void loadPreferences(storage).then((loaded) => {
      if (active) setPreferences(loaded);
    }).catch(() => {});
    return () => {
      active = false;
      engine.dispose?.();
    };
  }, [engine, storage]);

  function updatePreferences(next: PreferencesV1): void {
    setPreferences(next);
    void savePreferences(next, storage).catch(() => {});
  }

  return (
    <CoreWorkspace
      engine={engine}
      preferences={preferences}
      onPreferencesChange={updatePreferences}
    />
  );
}
