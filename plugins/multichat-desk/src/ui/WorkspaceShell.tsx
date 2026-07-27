import React, { type ReactNode } from "react";
import { Action, Spacer, Stack, Text } from "@atlas/api";

export type WorkspaceMode = "workspace" | "task-assignment" | "debate";

interface WorkspaceShellProps {
  readonly activeMode: WorkspaceMode;
  readonly slotCount: number;
  readonly layoutLocked?: boolean;
  readonly status?: string;
  readonly children: ReactNode;
  readonly onModeChange: (mode: WorkspaceMode) => void;
  readonly onLayoutChange?: (slotCount: number) => void;
  readonly onOpenSettings?: () => void;
  readonly onOpenHistory?: () => void;
}

const MODES: ReadonlyArray<{
  id: WorkspaceMode;
  title: string;
  icon: string;
}> = [
  { id: "workspace", title: "多 AI", icon: "sparkles" },
  { id: "task-assignment", title: "任务分配", icon: "list.bullet.clipboard" },
  { id: "debate", title: "辩论", icon: "bubble.left.and.bubble.right" },
];

export function WorkspaceShell({
  activeMode,
  slotCount,
  layoutLocked = false,
  status,
  children,
  onModeChange,
  onLayoutChange,
  onOpenSettings,
  onOpenHistory,
}: WorkspaceShellProps) {
  return (
    <Stack
      id="multichat-shell"
      spacing={12}
      style={{
        padding: 14,
        fill_width: true,
        fill_height: true,
        background: "canvas",
      }}
    >
      <Stack
        id="multichat-titlebar"
        axis="horizontal"
        alignment="center"
        spacing={10}
        style={{ fill_width: true, min_height: 38 }}
      >
        <Stack
          id="mode-switcher"
          axis="horizontal"
          alignment="center"
          spacing={2}
          style={{
            padding: 3,
            background: "surface",
            corner_radius: 10,
            shadow: "small",
          }}
        >
          {MODES.map((mode) => (
            <Action
              key={mode.id}
              id={`mode-${mode.id}`}
              title={mode.title}
              icon={mode.icon}
              selected={mode.id === activeMode}
              onAction={() => {
                if (mode.id !== activeMode) onModeChange(mode.id);
              }}
            />
          ))}
        </Stack>
        {onOpenSettings && (
          <Action
            id="open-settings"
            title="设置"
            icon="gearshape"
            iconOnly
            onAction={onOpenSettings}
          />
        )}
        {onOpenHistory && (
          <Action
            id="open-history"
            title="历史"
            icon="clock.arrow.circlepath"
            iconOnly
            onAction={onOpenHistory}
          />
        )}
        <Spacer id="titlebar-leading-space" />
        {onLayoutChange && (
          <Stack
            id="layout-switcher"
            axis="horizontal"
            alignment="center"
            spacing={2}
            style={{
              padding: 3,
              background: "surface",
              corner_radius: 12,
              shadow: "small",
            }}
          >
            {[1, 2, 3, 4].map((count) => (
              <Action
                key={count}
                id={`layout-${count}`}
                title={String(count)}
                icon={count === 1 ? "rectangle" : `rectangle.split.${count}x1`}
                iconOnly
                selected={count === slotCount}
                onAction={layoutLocked ? undefined : () => onLayoutChange(count)}
              />
            ))}
          </Stack>
        )}
        <Spacer id="titlebar-trailing-space" />
        {status && (
          <Stack
            id="workspace-status-chip"
            axis="horizontal"
            alignment="center"
            style={{
              padding: 7,
              background: "surface",
              corner_radius: 10,
              foreground: "secondary",
              font_size: 12,
            }}
          >
            <Text id="workspace-status-label" value={status} />
          </Stack>
        )}
      </Stack>
      {children}
    </Stack>
  );
}
