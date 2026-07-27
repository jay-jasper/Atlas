import React, { useState } from "react";
import { Action, Form, Spacer, Stack, Text, WebView } from "@atlas/api";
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
  const [reloadToken, setReloadToken] = useState(0);
  const paneId = `slot-${slotIndex}-${provider.id}`;
  const options = (locked
    ? [provider]
    : PROVIDERS.filter(
      (candidate) => candidate.id === provider.id
        || !selectedProviderIds.includes(candidate.id),
    )).map(({ id, name }) => ({ value: id, title: name }));

  return (
    <Stack
      id={`slot-${slotIndex}`}
      spacing={0}
      style={{
        fill_width: true,
        fill_height: true,
        min_width: 220,
        background: "surface",
        corner_radius: 18,
        border_color: "secondary",
        border_width: 1,
        shadow: "medium",
      }}
    >
      <Stack
        id={`slot-${slotIndex}-controls`}
        axis="horizontal"
        alignment="center"
        spacing={8}
        style={{ padding: 12, fill_width: true }}
      >
        <Form.Dropdown
          id={`provider-slot-${slotIndex}`}
          title={`Provider ${slotIndex + 1}`}
          value={provider.id}
          options={options}
          onChange={locked
            ? undefined
            : (value) => onProviderChange(value as ProviderId)}
        />
        <Spacer id={`${paneId}-header-space`} />
        {state?.phase && state.phase !== "idle" && (
          <Stack style={{ foreground: "secondary", font_size: 11 }}>
            <Text
              id={`${paneId}-status`}
              value={state.phase}
            />
          </Stack>
        )}
        <Action
          id={`reload-${paneId}`}
          title="刷新"
          icon="arrow.clockwise"
          iconOnly
          onAction={() => setReloadToken((value) => value + 1)}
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
      </Stack>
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
        showControls={false}
        reloadToken={reloadToken}
      />
    </Stack>
  );
}
