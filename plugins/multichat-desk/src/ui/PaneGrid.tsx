import React, { type ReactNode } from "react";
import { HStack, VStack } from "@atlas/api";

interface PaneGridProps {
  readonly panes: readonly ReactNode[];
}

export function PaneGrid({ panes }: PaneGridProps) {
  if (panes.length === 1) {
    return <VStack id="pane-grid">{panes[0]}</VStack>;
  }
  if (panes.length < 4) {
    return <HStack id="pane-grid">{panes}</HStack>;
  }
  return (
    <VStack id="pane-grid">
      <HStack id="pane-row-top">{panes.slice(0, 2)}</HStack>
      <HStack id="pane-row-bottom">{panes.slice(2, 4)}</HStack>
    </VStack>
  );
}
