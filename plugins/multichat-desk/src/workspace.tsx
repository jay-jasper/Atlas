import React, { useEffect, useRef, useState } from "react";
import {
  Action,
  LocalStorage,
  Text,
  VStack,
  ai,
  files,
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
  type BroadcastPrepareOptions,
  type PromptAssignment,
} from "./automation/transaction.js";
import { downloadImagePlan } from "./automation/plans.js";
import { Composer } from "./ui/Composer.js";
import { Pane } from "./ui/Pane.js";
import { PaneGrid } from "./ui/PaneGrid.js";
import {
  HistoryRepository,
  type WorkspaceHistoryState,
} from "./history/repository.js";
import {
  SummaryController,
  type SummaryControllerDependencies,
} from "./summaries/controller.js";
import {
  createNavigation,
  type AppRoute,
  type NavigationStore,
} from "./state/navigation.js";
import {
  SummaryView,
  type SummaryViewSource,
} from "./ui/SummaryView.js";
import { HistoryView } from "./ui/HistoryView.js";
import type { BroadcastMode } from "./workflows/modes.js";
import {
  UploadController,
  type UploadState,
} from "./workflows/uploads.js";
import {
  TaskAssignmentController,
  type TaskAssignmentState,
  type TaskTransactionPort,
} from "./workflows/task-assignment.js";
import type { BroadcastPreparationOptions } from "./workflows/modes.js";
import { TaskAssignmentView } from "./ui/TaskAssignmentView.js";
import {
  DebateController,
  type DebateExecutionPort,
  type DebateState,
} from "./workflows/debate.js";
import { DebateView } from "./ui/DebateView.js";
import type { SummaryRoleId } from "./summaries/roles.js";
import {
  WorkspaceShell,
  type WorkspaceMode,
} from "./ui/WorkspaceShell.js";
import { SettingsView } from "./ui/SettingsView.js";

export interface WorkspaceEngine {
  snapshot(): WorkspaceState;
  subscribe(listener: (state: WorkspaceState) => void): () => void;
  setDraft(draft: string): void;
  prepare(
    prompt: string,
    targets: readonly PaneTarget[],
    options?: BroadcastPrepareOptions,
  ): Promise<void>;
  prepareAssignments?(
    assignments: readonly PromptAssignment[],
    options: BroadcastPreparationOptions,
  ): Promise<void>;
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
  readonly onOpenSummary?: (snapshot: WorkspaceState) => void;
  readonly onOpenHistory?: () => void;
  readonly onOpenSettings?: () => void;
  readonly uploadController?: UploadController;
  readonly onTaskAssignment?: () => void;
  readonly onDebate?: () => void;
  readonly onDownloadImage?: (target: PaneTarget) => Promise<void>;
}

const IDLE_UPLOAD_STATE: UploadState = { phase: "idle", panes: {} };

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
  onOpenSummary,
  onOpenHistory,
  onOpenSettings,
  uploadController,
  onTaskAssignment,
  onDebate,
  onDownloadImage,
}: CoreWorkspaceProps) {
  const [state, setState] = useState(() => engine.snapshot());
  const [mode, setMode] = useState<BroadcastMode>("normal");
  const [uploadState, setUploadState] = useState<UploadState>(
    () => uploadController?.snapshot() ?? IDLE_UPLOAD_STATE,
  );

  useEffect(() => engine.subscribe(setState), [engine]);
  useEffect(
    () => uploadController?.subscribe(setUploadState),
    [uploadController],
  );

  const locked = state.phase !== "editing";
  const providerIds = preferences.providerIds.slice(0, preferences.slotCount);
  const targets = providerIds.map((providerId, slotIndex) => ({
    paneId: `slot-${slotIndex}-${providerId}`,
    providerId,
    selectorVersion: providerById(providerId).selectorVersion,
  }));

  function changeLayout(slotCount: number): void {
    if (locked) return;
    if (!Number.isInteger(slotCount) || slotCount < 1 || slotCount > 4) return;
    uploadController?.cancel();
    onPreferencesChange(repairPreferences({
      schemaVersion: 1,
      slotCount,
      providerIds,
    }));
  }

  function changeProvider(slotIndex: number, providerId: ProviderId): void {
    if (locked || !isProviderId(providerId)) return;
    uploadController?.cancel();
    const nextProviderIds = [...providerIds];
    nextProviderIds[slotIndex] = providerId;
    onPreferencesChange(repairPreferences({
      schemaVersion: 1,
      slotCount: preferences.slotCount,
      providerIds: nextProviderIds,
    }));
  }

  return (
    <WorkspaceShell
      activeMode="workspace"
      slotCount={preferences.slotCount}
      layoutLocked={locked}
      status={state.phase}
      onModeChange={(next) => {
        if (next === "task-assignment") onTaskAssignment?.();
        if (next === "debate") onDebate?.();
      }}
      onLayoutChange={changeLayout}
      onOpenSettings={onOpenSettings}
      onOpenHistory={onOpenHistory}
    >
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
            uploadState={uploadState.panes[paneId]}
            onRetryUpload={uploadController
              ? (failedPaneId) => run(() => uploadController.retry([failedPaneId]))
              : undefined}
            canDownloadImage={
              mode === "imageGeneration"
              && state.panes[paneId]?.phase === "collected"
              && Boolean(provider.imageDownload)
            }
            onDownloadImage={onDownloadImage
              ? () => run(() => onDownloadImage(targets[slotIndex]))
              : undefined}
          />
        );
      })} />
      <Composer
        phase={state.phase}
        prompt={state.draft}
        mode={mode}
        onModeChange={setMode}
        onAttach={uploadController
          ? () => run(() => uploadController.pickAndUpload(targets))
          : undefined}
        onPromptChange={(draft) => engine.setDraft(draft)}
        onPrepare={() => run(() => engine.prepare(state.draft, targets, {
          label: state.draft,
          mode,
        }))}
        onConfirm={() => run(() => engine.confirmSend())}
        onCancel={() => run(() => engine.cancel())}
        canSummarize={Object.values(state.panes).some(
          ({ phase }) => phase === "collected",
        )}
        onOpenSummary={onOpenSummary ? () => onOpenSummary(state) : undefined}
      />
    </WorkspaceShell>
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
  return new BroadcastTransaction(port, { pluginVersion: "0.5.0" });
}

export interface WorkspaceDependencies {
  readonly storage?: PreferencesStorage;
  readonly createEngine?: () => WorkspaceEngine;
  readonly createHistory?: () => HistoryRepository;
  readonly history?: Pick<HistoryRepository, "recordWorkspaceState">;
  readonly navigation?: NavigationStore;
  readonly ai?: SummaryControllerDependencies["ai"];
  readonly createUploadController?: () => UploadController;
  readonly createTaskController?: (
    transaction: WorkspaceEngine,
  ) => TaskAssignmentController;
  readonly createDebateController?: () => DebateController;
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
  const historyRef = useRef<HistoryRepository | undefined>(undefined);
  if (!historyRef.current) {
    historyRef.current = dependencies.createHistory?.()
      ?? new HistoryRepository(LocalStorage);
  }
  const repository = historyRef.current;
  const persistence = dependencies.history ?? repository;
  const navigationRef = useRef<NavigationStore | undefined>(undefined);
  if (!navigationRef.current) {
    navigationRef.current = dependencies.navigation ?? createNavigation();
  }
  const navigation = navigationRef.current;
  const summaryControllerRef = useRef<SummaryController | undefined>(undefined);
  if (!summaryControllerRef.current) {
    summaryControllerRef.current = new SummaryController({
      ai: dependencies.ai ?? ai,
      history: repository,
      now: Date.now,
      createId: () => crypto.randomUUID(),
    });
  }
  const summaryController = summaryControllerRef.current;
  const taskControllerRef = useRef<TaskAssignmentController | undefined>(undefined);
  const debateControllerRef = useRef<DebateController | undefined>(undefined);
  const uploadControllerRef = useRef<UploadController | undefined>(undefined);
  if (!uploadControllerRef.current) {
    uploadControllerRef.current = dependencies.createUploadController?.()
      ?? new UploadController({
        files,
        automation: webview,
      });
  }
  const uploadController = uploadControllerRef.current;
  const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES);
  const [route, setRoute] = useState(() => navigation.snapshot());
  const [summarySource, setSummarySource] = useState<SummaryViewSource>();
  const [summaryInitialRoleId, setSummaryInitialRoleId] = useState<SummaryRoleId>();
  const [summaryReturnRoute, setSummaryReturnRoute] = useState<AppRoute>({
    kind: "workspace",
  });

  useEffect(() => {
    let active = true;
    void loadPreferences(storage).then((loaded) => {
      if (active) setPreferences(loaded);
    }).catch(() => {});
    return () => {
      active = false;
      engine.dispose?.();
      uploadController.dispose();
      void taskControllerRef.current?.dispose();
      void debateControllerRef.current?.dispose();
      void summaryController.dispose();
    };
  }, [engine, storage, summaryController, uploadController]);

  useEffect(() => navigation.subscribe(setRoute), [navigation]);

  useEffect(() => engine.subscribe((state) => {
    const historyState = workspaceHistoryState(
      state,
      taskControllerRef.current?.snapshot(),
    );
    if (historyState) {
      void persistence.recordWorkspaceState(historyState).catch(() => {});
    }
  }), [engine, persistence]);

  function updatePreferences(next: PreferencesV1): void {
    setPreferences(next);
    void savePreferences(next, storage).catch(() => {});
  }

  function ensureTaskController(): TaskAssignmentController | undefined {
    if (taskControllerRef.current) return taskControllerRef.current;
    if (dependencies.createTaskController) {
      taskControllerRef.current = dependencies.createTaskController(engine);
      return taskControllerRef.current;
    }
    if (!engine.prepareAssignments) return undefined;
    taskControllerRef.current = new TaskAssignmentController({
      ai: dependencies.ai ?? ai,
      transaction: engine as TaskTransactionPort,
    });
    return taskControllerRef.current;
  }

  function ensureDebateController(): DebateController {
    if (debateControllerRef.current) return debateControllerRef.current;
    if (dependencies.createDebateController) {
      debateControllerRef.current = dependencies.createDebateController();
      return debateControllerRef.current;
    }
    const port: DebateExecutionPort = {
      run: (plan) => webview.run(plan),
      delay: abortableDelay,
    };
    debateControllerRef.current = new DebateController({
      port,
      storage: LocalStorage,
      history: repository,
      now: Date.now,
      createId: () => crypto.randomUUID(),
    });
    return debateControllerRef.current;
  }

  function navigateMode(mode: WorkspaceMode): void {
    if (mode === "workspace") {
      navigation.navigate({ kind: "workspace" });
      return;
    }
    if (mode === "task-assignment") {
      if (ensureTaskController()) {
        navigation.navigate({ kind: "task-assignment" });
      }
      return;
    }
    ensureDebateController();
    navigation.navigate({ kind: "debate" });
  }

  if (route.kind === "task-assignment") {
    const controller = ensureTaskController();
    if (!controller) {
      return (
        <VStack id="task-assignment-unavailable">
          <Text id="task-assignment-error" value="task-assignment-unavailable" />
          <Action
            id="back-task-workspace"
            title="Workspace"
            icon="arrow.left"
            onAction={() => navigation.navigate({ kind: "workspace" })}
          />
        </VStack>
      );
    }
    const leaveTask = (next: WorkspaceMode = "workspace") => {
      void controller.dispose().finally(() => {
        if (taskControllerRef.current === controller) {
          taskControllerRef.current = undefined;
        }
        navigateMode(next);
      });
    };
    return (
      <WorkspaceShell
        activeMode="task-assignment"
        slotCount={preferences.slotCount}
        onModeChange={(next) => leaveTask(next)}
        onOpenSettings={() => {
          void controller.dispose().finally(() => {
            taskControllerRef.current = undefined;
            navigation.navigate({ kind: "settings" });
          });
        }}
        onOpenHistory={() => {
          void controller.dispose().finally(() => {
            taskControllerRef.current = undefined;
            navigation.navigate({ kind: "history", tab: "conversation" });
          });
        }}
      >
        <TaskAssignmentView
          controller={controller}
          engine={engine}
          preferences={preferences}
          onBack={() => leaveTask()}
        />
      </WorkspaceShell>
    );
  }

  if (route.kind === "debate") {
    const controller = ensureDebateController();
    const leaveDebate = (next: WorkspaceMode = "workspace") => {
      void controller.dispose().finally(() => {
        if (debateControllerRef.current === controller) {
          debateControllerRef.current = undefined;
        }
        navigateMode(next);
      });
    };
    return (
      <WorkspaceShell
        activeMode="debate"
        slotCount={2}
        onModeChange={(next) => leaveDebate(next)}
        onOpenSettings={() => {
          void controller.dispose().finally(() => {
            debateControllerRef.current = undefined;
            navigation.navigate({ kind: "settings" });
          });
        }}
        onOpenHistory={() => {
          void controller.dispose().finally(() => {
            debateControllerRef.current = undefined;
            navigation.navigate({ kind: "history", tab: "conversation" });
          });
        }}
      >
        <DebateView
          controller={controller}
          initialProviderIds={preferences.providerIds}
          onBack={() => leaveDebate()}
          onGenerateVerdict={(state, targets) => {
            const source = debateVerdictSource(
              state,
              targets,
              repository.currentConversationId ?? "conversation-pending",
              controller.historyId() ?? "debate-pending",
            );
            if (!source) return;
            setSummarySource(source);
            setSummaryInitialRoleId("debate-verdict");
            setSummaryReturnRoute({ kind: "debate" });
            navigation.navigate({ kind: "summary" });
          }}
        />
      </WorkspaceShell>
    );
  }

  if (route.kind === "summary") {
    if (summarySource) {
      return (
        <SummaryView
          key={`${summarySource.sourceTurnId}:${summaryInitialRoleId ?? "default"}`}
          controller={summaryController}
          source={summarySource}
          initialRoleId={summaryInitialRoleId}
          onBack={() => navigation.navigate(summaryReturnRoute)}
        />
      );
    }
    return (
      <VStack id="summary-route">
        <Action
          id="back-workspace"
          title="Workspace"
          icon="arrow.left"
          onAction={() => navigation.navigate({ kind: "workspace" })}
        />
      </VStack>
    );
  }
  if (route.kind === "history") {
    return (
      <WorkspaceShell
        activeMode="workspace"
        slotCount={preferences.slotCount}
        onModeChange={navigateMode}
        onOpenSettings={() => navigation.navigate({ kind: "settings" })}
        onOpenHistory={() => {}}
      >
        <HistoryView
          repository={repository}
          initialTab={route.tab}
          onBack={() => navigation.navigate({ kind: "workspace" })}
        />
      </WorkspaceShell>
    );
  }
  if (route.kind === "settings") {
    return (
      <WorkspaceShell
        activeMode="workspace"
        slotCount={preferences.slotCount}
        onModeChange={navigateMode}
        onOpenSettings={() => {}}
        onOpenHistory={() => navigation.navigate({
          kind: "history",
          tab: "conversation",
        })}
      >
        <SettingsView
          preferences={preferences}
          onChange={updatePreferences}
        />
      </WorkspaceShell>
    );
  }
  return (
    <CoreWorkspace
      engine={engine}
      preferences={preferences}
      onPreferencesChange={updatePreferences}
      uploadController={uploadController}
      onTaskAssignment={() => {
        if (ensureTaskController()) {
          navigation.navigate({ kind: "task-assignment" });
        }
      }}
      onDebate={() => {
        ensureDebateController();
        navigation.navigate({ kind: "debate" });
      }}
      onDownloadImage={async (target) => {
        await webview.run(downloadImagePlan(
          target,
          `multichat-${target.providerId}-image.png`,
        ));
      }}
      onOpenSummary={(snapshot) => {
        const source = summaryViewSource(
          snapshot,
          repository.currentConversationId ?? "conversation-pending",
        );
        if (source) setSummarySource(source);
        setSummaryInitialRoleId(undefined);
        setSummaryReturnRoute({ kind: "workspace" });
        navigation.navigate({ kind: "summary" });
      }}
      onOpenHistory={() => navigation.navigate({
        kind: "history",
        tab: "conversation",
      })}
      onOpenSettings={() => navigation.navigate({ kind: "settings" })}
    />
  );
}

function summaryViewSource(
  state: WorkspaceState,
  conversationId: string,
): SummaryViewSource | undefined {
  if (!state.token || !state.preparedPrompt) return undefined;
  const sources = state.targets.flatMap((target) => {
    const pane = state.panes[target.paneId];
    if (pane?.phase !== "collected" || pane.answer === undefined) return [];
    return [{
      providerId: target.providerId,
      providerName: providerById(target.providerId).name,
      content: pane.answer,
    }];
  });
  if (sources.length === 0) return undefined;
  return {
    sourceConversationId: conversationId,
    sourceTurnId: state.token,
    title: [...state.preparedPrompt.trim()].slice(0, 80).join(""),
    question: state.preparedPrompt,
    sources,
  };
}

export function debateVerdictSource(
  state: DebateState,
  targets: readonly PaneTarget[],
  conversationId: string,
  turnId: string,
): SummaryViewSource | undefined {
  if (
    state.phase !== "finished"
    || !state.topic.trim()
    || targets.length !== 2
    || targets[0]?.providerId === targets[1]?.providerId
  ) {
    return undefined;
  }
  const completedRounds = new Set(state.turns
    .filter(({ side }) => side === 0)
    .map(({ round }) => round)
    .filter((round) => state.turns.some((speech) =>
      speech.round === round && speech.side === 1
    )));
  if (completedRounds.size === 0) return undefined;

  const sources = targets.map((target, side) => {
    const content = state.turns
      .filter((speech) =>
        speech.side === side && completedRounds.has(speech.round)
      )
      .sort((left, right) => left.round - right.round)
      .map((speech) =>
        `【第 ${speech.round + 1} 轮·${side === 0 ? "正方" : "反方"}】\n${speech.speech}`
      )
      .join("\n\n");
    return {
      providerId: target.providerId,
      providerName: providerById(target.providerId).name,
      content,
    };
  });
  if (sources.some(({ content }) => !content.trim())) return undefined;

  return {
    sourceConversationId: conversationId,
    sourceTurnId: turnId,
    title: [...`Debate Verdict: ${state.topic.trim()}`].slice(0, 80).join(""),
    question: state.topic.trim(),
    sources,
  };
}

function workspaceHistoryState(
  state: WorkspaceState,
  task?: TaskAssignmentState,
): WorkspaceHistoryState | undefined {
  if (
    (state.phase !== "partial" && state.phase !== "completed")
    || !state.token
    || !state.preparedPrompt
  ) {
    return undefined;
  }
  return {
    token: state.token,
    phase: state.phase,
    prompt: state.preparedPrompt,
    panes: state.targets.map((target) => {
      const pane = state.panes[target.paneId];
      if (pane?.phase === "collected") {
        return {
          providerId: target.providerId,
          status: "collected" as const,
          content: pane.answer ?? "",
        };
      }
      return {
        providerId: target.providerId,
        status: "failed" as const,
        errorCode: pane?.errorCode ?? "collection-incomplete",
      };
    }),
    product: taskAssignmentHistory(state, task),
  };
}

function taskAssignmentHistory(
  state: WorkspaceState,
  task: TaskAssignmentState | undefined,
): WorkspaceHistoryState["product"] {
  if (
    !task
    || !task.goal.trim()
    || task.tasks.length !== state.targets.length
    || task.tasks.some((subtask) => !subtask.trim())
  ) {
    return undefined;
  }
  return {
    schemaVersion: 1,
    productMode: "task-assignment",
    goal: task.goal.trim(),
    assignments: state.targets.map((target, index) => {
      const pane = state.panes[target.paneId];
      if (pane?.phase === "collected") {
        return {
          providerId: target.providerId,
          subtask: task.tasks[index].trim(),
          status: "collected" as const,
          answer: pane.answer ?? "",
        };
      }
      return {
        providerId: target.providerId,
        subtask: task.tasks[index].trim(),
        status: "failed" as const,
        errorCode: pane?.errorCode ?? "collection-incomplete",
      };
    }),
  };
}
