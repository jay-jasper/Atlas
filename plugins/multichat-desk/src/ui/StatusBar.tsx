import React from "react";
import { Text } from "@atlas/api";
import type { WorkspaceState } from "../state/model.js";

function statusText(state: WorkspaceState): string {
  const panes = Object.values(state.panes);
  const collected = panes.filter((pane) => pane.phase === "collected").length;
  const failed = panes.filter(
    (pane) => pane.phase === "fill-failed"
      || pane.phase === "send-failed"
      || pane.phase === "collection-failed"
      || pane.phase === "unavailable",
  ).length;
  if (state.phase === "partial") {
    return `Partial · ${collected} collected · ${failed} need attention`;
  }
  if (state.phase === "completed") {
    return `Completed · ${collected} answers collected`;
  }
  return state.phase[0].toUpperCase() + state.phase.slice(1);
}

export function StatusBar({ state }: { readonly state: WorkspaceState }) {
  return <Text id="broadcast-status" value={statusText(state)} />;
}
