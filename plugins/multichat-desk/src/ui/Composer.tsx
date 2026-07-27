import React from "react";
import { Action, Form, Spacer, Stack, Text } from "@atlas/api";
import type { BroadcastPhase } from "../state/model.js";
import type { BroadcastMode } from "../workflows/modes.js";

interface ComposerProps {
  readonly phase: BroadcastPhase;
  readonly prompt: string;
  readonly onPromptChange: (value: string) => void;
  readonly onPrepare: () => void;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly canSummarize?: boolean;
  readonly onOpenSummary?: () => void;
  readonly mode?: BroadcastMode;
  readonly onModeChange?: (mode: BroadcastMode) => void;
  readonly onAttach?: () => void;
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
  mode = "normal",
  onModeChange = () => {},
  onAttach,
}: ComposerProps) {
  const editing = phase === "editing";

  function newConversation(): void {
    onModeChange("normal");
    if (!editing) onCancel();
  }

  return (
    <Stack
      id="broadcast-composer"
      axis="horizontal"
      alignment="center"
      spacing={14}
      style={{ fill_width: true, min_height: 104 }}
    >
      <Stack
        id="workflow-shortcuts"
        axis="horizontal"
        alignment="center"
        spacing={6}
      >
        <Action
          id="mode-image-generation"
          title="AI 生图"
          icon="photo"
          selected={mode === "imageGeneration"}
          onAction={editing ? () => onModeChange("imageGeneration") : undefined}
        />
        <Action
          id="mode-deep-research"
          title="深度研究"
          icon="microscope"
          selected={mode === "deepResearch"}
          onAction={editing ? () => onModeChange("deepResearch") : undefined}
        />
        <Action
          id="new-conversation"
          title="开启新对话"
          icon="plus"
          selected={mode === "normal"}
          onAction={newConversation}
        />
      </Stack>
      <Stack
        id="prompt-surface"
        spacing={4}
        style={{
          padding: 12,
          fill_width: true,
          min_height: 78,
          background: "surface",
          corner_radius: 18,
          border_color: "secondary",
          border_width: 1,
          shadow: "small",
        }}
      >
        <Form.TextArea
          id="broadcast-prompt"
          title="Prompt"
          placeholder="向 AI 模型提问…"
          value={prompt}
          onChange={editing ? onPromptChange : undefined}
        />
        <Stack
          id="broadcast-inline-actions"
          axis="horizontal"
          alignment="center"
          spacing={8}
          style={{ fill_width: true }}
        >
          <Action
            id="attach-file"
            title="添加附件"
            icon="paperclip"
            iconOnly
            onAction={editing ? onAttach : undefined}
          />
          {!editing && (
            <Stack style={{ foreground: "secondary", font_size: 11 }}>
              <Text id="broadcast-phase" value={phase} />
            </Stack>
          )}
          <Spacer id="composer-action-space" />
          {editing && (
            <Action
              id="prepare-broadcast"
              title="准备发送"
              icon="arrow.up"
              selected
              onAction={onPrepare}
            />
          )}
          {phase === "prepared" && (
            <>
              <Action
                id="cancel-broadcast"
                title="取消"
                icon="xmark.circle"
                onAction={onCancel}
              />
              <Action
                id="confirm-send"
                title="确认发送"
                icon="paperplane.fill"
                selected
                onAction={onConfirm}
              />
            </>
          )}
          {!editing && phase !== "prepared" && (
            <Action
              id="cancel-broadcast"
              title={phase === "completed" ? "新对话" : "取消"}
              icon="xmark.circle"
              onAction={onCancel}
            />
          )}
        </Stack>
      </Stack>
      {canSummarize && onOpenSummary && (
        <Action
          id="open-summary"
          title="生成总结"
          icon="sparkles"
          selected
          onAction={onOpenSummary}
        />
      )}
    </Stack>
  );
}
