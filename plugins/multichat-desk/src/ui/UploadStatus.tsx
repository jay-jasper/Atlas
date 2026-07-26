import React from "react";
import { Action, HStack, Text } from "@atlas/api";
import type { UploadPaneState } from "../workflows/uploads.js";

interface UploadStatusProps {
  readonly paneId: string;
  readonly state?: UploadPaneState;
  readonly onRetry?: (paneId: string) => void;
}

export function UploadStatus({
  paneId,
  state,
  onRetry,
}: UploadStatusProps) {
  if (!state) return null;
  return (
    <HStack id={`upload-${paneId}`}>
      <Text id={`upload-status-${paneId}`} value={`File: ${state.status}`} />
      {state.status === "failed" && onRetry && (
        <Action
          id={`retry-upload-${paneId}`}
          title="Retry File Upload"
          icon="arrow.clockwise"
          onAction={() => onRetry(paneId)}
        />
      )}
    </HStack>
  );
}
