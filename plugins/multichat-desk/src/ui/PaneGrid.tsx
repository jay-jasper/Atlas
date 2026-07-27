import React, { type ReactNode } from "react";
import { Stack } from "@atlas/api";

interface PaneGridProps {
  readonly panes: readonly ReactNode[];
}

export function PaneGrid({ panes }: PaneGridProps) {
  if (panes.length === 1) {
    return (
      <Stack id="pane-grid" style={{ fill_width: true, fill_height: true }}>
        {panes[0]}
      </Stack>
    );
  }
  if (panes.length < 4) {
    return (
      <Stack
        id="pane-grid"
        axis="horizontal"
        spacing={14}
        style={{ fill_width: true, fill_height: true }}
      >
        {panes}
      </Stack>
    );
  }
  return (
    <Stack id="pane-grid" spacing={14} style={{ fill_width: true, fill_height: true }}>
      <Stack
        id="pane-row-top"
        axis="horizontal"
        spacing={14}
        style={{ fill_width: true, fill_height: true }}
      >
        {panes.slice(0, 2)}
      </Stack>
      <Stack
        id="pane-row-bottom"
        axis="horizontal"
        spacing={14}
        style={{ fill_width: true, fill_height: true }}
      >
        {panes.slice(2, 4)}
      </Stack>
    </Stack>
  );
}
