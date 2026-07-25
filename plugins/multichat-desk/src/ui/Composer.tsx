import React from "react";
import { Action, Form, HStack, VStack } from "@atlas/api";
import type { BroadcastPhase } from "../state/model.js";

interface ComposerProps {
  readonly phase: BroadcastPhase;
  readonly prompt: string;
  readonly onPromptChange: (value: string) => void;
  readonly onPrepare: () => void;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function Composer({
  phase,
  prompt,
  onPromptChange,
  onPrepare,
  onConfirm,
  onCancel,
}: ComposerProps) {
  const editing = phase === "editing";
  return (
    <VStack id="broadcast-composer">
      <Form.TextArea
        id="broadcast-prompt"
        title="Prompt"
        placeholder="Ask all selected providers…"
        value={prompt}
        onChange={editing ? onPromptChange : undefined}
      />
      <HStack id="broadcast-actions">
        {editing && (
          <Action
            id="prepare-broadcast"
            title="Prepare"
            icon="doc.on.doc"
            onAction={onPrepare}
          />
        )}
        {phase === "prepared" && (
          <Action
            id="confirm-send"
            title="Confirm Send"
            icon="paperplane"
            onAction={onConfirm}
          />
        )}
        {!editing && (
          <Action
            id="cancel-broadcast"
            title={phase === "completed" ? "New Broadcast" : "Cancel"}
            icon="xmark.circle"
            onAction={onCancel}
          />
        )}
      </HStack>
    </VStack>
  );
}
