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
  readonly canSummarize?: boolean;
  readonly onOpenSummary?: () => void;
  readonly onOpenHistory?: () => void;
}

export function Composer({
  phase,
  prompt,
  onPromptChange,
  onPrepare,
  onConfirm,
  onCancel,
  canSummarize = false,
  onOpenSummary,
  onOpenHistory,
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
        {canSummarize && onOpenSummary && (
          <Action
            id="open-summary"
            title="Generate Summary"
            icon="sparkles"
            onAction={onOpenSummary}
          />
        )}
        {onOpenHistory && (
          <Action
            id="open-history"
            title="History"
            icon="clock"
            onAction={onOpenHistory}
          />
        )}
      </HStack>
    </VStack>
  );
}
