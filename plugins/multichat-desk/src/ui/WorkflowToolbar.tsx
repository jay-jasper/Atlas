import React from "react";
import { Action, Form, HStack } from "@atlas/api";
import type { BroadcastMode } from "../workflows/modes.js";

const MODE_OPTIONS: ReadonlyArray<{ value: BroadcastMode; title: string }> = [
  { value: "normal", title: "Standard" },
  { value: "deepResearch", title: "Deep Research" },
  { value: "imageGeneration", title: "Image Generation" },
];

interface WorkflowToolbarProps {
  readonly mode: BroadcastMode;
  readonly locked: boolean;
  readonly onModeChange: (mode: BroadcastMode) => void;
  readonly onAttach?: () => void;
  readonly onTaskAssignment?: () => void;
  readonly onDebate?: () => void;
}

export function WorkflowToolbar({
  mode,
  locked,
  onModeChange,
  onAttach,
  onTaskAssignment,
  onDebate,
}: WorkflowToolbarProps) {
  const selected = MODE_OPTIONS.find(({ value }) => value === mode) ?? MODE_OPTIONS[0];
  return (
    <HStack id="workflow-toolbar">
      <Form.Dropdown
        id="workflow-mode"
        title="Mode"
        value={mode}
        options={locked ? [selected] : MODE_OPTIONS}
        onChange={locked ? undefined : (value) => onModeChange(value as BroadcastMode)}
      />
      <Action
        id="attach-file"
        title="Attach File"
        icon="paperclip"
        onAction={locked ? undefined : onAttach}
      />
      <Action
        id="task-assignment"
        title="Task Assignment"
        icon="list.bullet.clipboard"
        onAction={locked ? undefined : onTaskAssignment}
      />
      <Action
        id="start-debate"
        title="Debate"
        icon="bubble.left.and.bubble.right"
        onAction={locked ? undefined : onDebate}
      />
    </HStack>
  );
}
