import React from "react";
import { Action, Form, HStack, Text, VStack, WebView } from "@atlas/api";
import { PROVIDERS } from "../providers/catalog.js";
import type { ProviderDefinition, ProviderId } from "../providers/schema.js";
import type { PaneState } from "../state/model.js";
import type { UploadPaneState } from "../workflows/uploads.js";
import { UploadStatus } from "./UploadStatus.js";

interface PaneProps {
  readonly slotIndex: number;
  readonly provider: ProviderDefinition;
  readonly selectedProviderIds: readonly ProviderId[];
  readonly locked: boolean;
  readonly state?: PaneState;
  readonly onProviderChange: (providerId: ProviderId) => void;
  readonly onRetry: (paneId: string) => void;
  readonly onContinue: (paneId: string) => void;
  readonly uploadState?: UploadPaneState;
  readonly onRetryUpload?: (paneId: string) => void;
  readonly canDownloadImage?: boolean;
  readonly onDownloadImage?: (paneId: string) => void;
}

export function Pane({
  slotIndex,
  provider,
  selectedProviderIds,
  locked,
  state,
  onProviderChange,
  onRetry,
  onContinue,
  uploadState,
  onRetryUpload,
  canDownloadImage = false,
  onDownloadImage,
}: PaneProps) {
  const paneId = `slot-${slotIndex}-${provider.id}`;
  const options = (locked
    ? [provider]
    : PROVIDERS.filter(
      (candidate) => candidate.id === provider.id
        || !selectedProviderIds.includes(candidate.id),
    )).map(({ id, name }) => ({ value: id, title: name }));

  return (
    <VStack id={`slot-${slotIndex}`}>
      <HStack id={`slot-${slotIndex}-controls`}>
        <Form.Dropdown
          id={`provider-slot-${slotIndex}`}
          title={`Provider ${slotIndex + 1}`}
          value={provider.id}
          options={options}
          onChange={locked
            ? undefined
            : (value) => onProviderChange(value as ProviderId)}
        />
        <Text
          id={`${paneId}-status`}
          value={state?.phase ?? "idle"}
        />
        {state?.phase === "send-failed" && (
          <Action
            id={`retry-${paneId}`}
            title="Retry Send"
            icon="arrow.clockwise"
            onAction={() => onRetry(paneId)}
          />
        )}
        {state?.phase === "collection-failed" && (
          <Action
            id={`continue-${paneId}`}
            title="Continue Waiting"
            icon="hourglass"
            onAction={() => onContinue(paneId)}
          />
        )}
        {canDownloadImage && onDownloadImage && (
          <Action
            id={`download-image-${paneId}`}
            title="Download Image"
            icon="arrow.down.circle"
            onAction={() => onDownloadImage(paneId)}
          />
        )}
      </HStack>
      <UploadStatus
        paneId={paneId}
        state={uploadState}
        onRetry={onRetryUpload}
      />
      <WebView
        id={paneId}
        url={provider.startUrl}
        allowedHosts={provider.allowedHosts}
        profile={provider.profile}
        persistent
      />
    </VStack>
  );
}
