import React, { useEffect, useState } from "react";
import {
  Action,
  Form,
  HStack,
  Stack,
  Text,
} from "@atlas/api";
import { providerById } from "../providers/catalog.js";
import type { PreferencesV1 } from "../state/preferences.js";
import type {
  PaneTarget,
  WorkspaceState,
} from "../state/model.js";
import type {
  TaskAssignmentState,
} from "../workflows/task-assignment.js";
import { Pane } from "./Pane.js";
import { PaneGrid } from "./PaneGrid.js";

export interface TaskAssignmentViewController {
  snapshot(): TaskAssignmentState;
  subscribe(listener: (state: TaskAssignmentState) => void): () => void;
  setGoal(goal: string): void;
  setTask(index: number, value: string): void;
  split(goal: string, targets: readonly PaneTarget[]): Promise<void>;
  prepare(): Promise<void>;
  confirm(): Promise<void>;
  retry(paneIds: readonly string[]): Promise<void>;
  continueWaiting(paneId: string): Promise<void>;
  cancel(): Promise<void>;
  dispose(): Promise<void>;
}

export interface TaskWorkspacePort {
  snapshot(): WorkspaceState;
  subscribe(listener: (state: WorkspaceState) => void): () => void;
}

interface TaskAssignmentViewProps {
  readonly controller: TaskAssignmentViewController;
  readonly engine: TaskWorkspacePort;
  readonly preferences: PreferencesV1;
  readonly onBack: () => void;
}

function run(action: () => Promise<void>): void {
  void action().catch(() => {});
}

export function TaskAssignmentView({
  controller,
  engine,
  preferences,
  onBack,
}: TaskAssignmentViewProps) {
  const [state, setState] = useState(() => controller.snapshot());
  const [workspace, setWorkspace] = useState(() => engine.snapshot());
  useEffect(() => controller.subscribe(setState), [controller]);
  useEffect(() => engine.subscribe(setWorkspace), [engine]);
  useEffect(() => () => {
    void controller.dispose();
  }, [controller]);

  const providerIds = preferences.providerIds.slice(0, preferences.slotCount);
  const targets = providerIds.map((providerId, slotIndex) => ({
    paneId: `slot-${slotIndex}-${providerId}`,
    providerId,
    selectorVersion: providerById(providerId).selectorVersion,
  }));
  const editable = state.phase === "editing" || state.phase === "reviewing";
  const canLeave = editable || state.phase === "completed";

  return (
    <Stack
      id="task-assignment-route"
      spacing={12}
      style={{ fill_width: true, fill_height: true }}
    >
      <HStack id="task-assignment-header">
        {canLeave && (
          <Action
            id="back-task-workspace"
            title="Workspace"
            icon="arrow.left"
            onAction={onBack}
          />
        )}
        <Text id="task-phase" value={state.phase} />
        {state.errorCode && (
          <Text id="task-error" value={state.errorCode} />
        )}
      </HStack>
      <Form.TextArea
        id="task-goal"
        title="Overall Goal"
        placeholder="Describe the goal to split across the visible panes…"
        value={state.goal}
        onChange={editable ? (goal) => controller.setGoal(goal) : undefined}
      />
      <Stack
        id="task-editors"
        spacing={8}
        style={{
          padding: 12,
          fill_width: true,
          background: "surface",
          corner_radius: 14,
          border_color: "secondary",
          border_width: 1,
        }}
      >
        {targets.map((target, index) => (
          <Form.TextArea
            key={target.paneId}
            id={`task-subtask-${index}`}
            title={`Task ${index + 1} · ${providerById(target.providerId).name}`}
            placeholder={`Independent task for ${providerById(target.providerId).name}`}
            value={state.tasks[index] ?? ""}
            onChange={state.phase === "reviewing"
              ? (value) => controller.setTask(index, value)
              : undefined}
          />
        ))}
      </Stack>
      <HStack id="task-actions">
        {editable && (
          <Action
            id="split-tasks"
            title={state.phase === "reviewing" ? "Split Again" : "Split Tasks"}
            icon="sparkles"
            onAction={() => run(() => controller.split(state.goal, targets))}
          />
        )}
        {state.phase === "splitting" && (
          <Action
            id="cancel-task-split"
            title="Cancel Split"
            icon="xmark.circle"
            onAction={() => run(() => controller.cancel())}
          />
        )}
        {state.phase === "reviewing" && (
          <Action
            id="prepare-task-assignment"
            title="Prepare Tasks"
            icon="doc.on.doc"
            onAction={() => run(() => controller.prepare())}
          />
        )}
        {state.phase === "prepared" && (
          <Action
            id="confirm-task-send"
            title="Confirm Send"
            icon="paperplane"
            onAction={() => run(() => controller.confirm())}
          />
        )}
        {!canLeave && state.phase !== "splitting" && (
          <Action
            id="cancel-task-workflow"
            title="Cancel"
            icon="xmark.circle"
            onAction={() => run(() => controller.cancel())}
          />
        )}
      </HStack>
      <PaneGrid panes={targets.map((target, slotIndex) => {
        const provider = providerById(target.providerId);
        return (
          <Pane
            key={target.paneId}
            slotIndex={slotIndex}
            provider={provider}
            selectedProviderIds={providerIds}
            locked
            state={workspace.panes[target.paneId]}
            onProviderChange={() => {}}
            onRetry={(paneId) => run(() => controller.retry([paneId]))}
            onContinue={(paneId) => run(() => controller.continueWaiting(paneId))}
          />
        );
      })} />
    </Stack>
  );
}
