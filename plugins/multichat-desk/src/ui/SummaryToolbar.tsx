import React from "react";
import {
  Action,
  Form,
  HStack,
  Text,
  VStack,
  type AIStatus,
} from "@atlas/api";
import type { ProviderId } from "../providers/schema.js";
import {
  SUMMARY_ROLES,
  type SummaryRoleId,
} from "../summaries/roles.js";
import type { SummaryViewSource } from "./SummaryView.js";

const CONTEXT_OPTIONS = Array.from({ length: 21 }, (_, value) => ({
  value: String(value),
  title: String(value),
}));

export interface SummaryToolbarProps {
  readonly source: SummaryViewSource;
  readonly selectedProviderIds: ReadonlySet<ProviderId>;
  readonly roleId: SummaryRoleId;
  readonly contextRounds: number;
  readonly reasoningVisible: boolean;
  readonly requirement: string;
  readonly aiStatus?: AIStatus;
  readonly streaming: boolean;
  readonly truncatedProviderIds: readonly ProviderId[];
  readonly onSourceChange: (providerId: ProviderId, selected: boolean) => void;
  readonly onRoleChange: (roleId: SummaryRoleId) => void;
  readonly onContextRoundsChange: (value: number) => void;
  readonly onReasoningVisibleChange: (value: boolean) => void;
  readonly onRequirementChange: (value: string) => void;
  readonly onGenerate: () => void;
  readonly onStop: () => void;
  readonly onBack?: () => void;
}

export function SummaryToolbar(props: SummaryToolbarProps) {
  const configured = props.aiStatus?.configured === true;
  const canGenerate = configured
    && props.selectedProviderIds.size > 0
    && !props.streaming;
  const truncatedNames = props.source.sources
    .filter(({ providerId }) => props.truncatedProviderIds.includes(providerId))
    .map(({ providerName }) => providerName);

  return (
    <VStack id="summary-toolbar">
      <HStack id="summary-navigation">
        {props.onBack && (
          <Action
            id="summary-back"
            title="Workspace"
            icon="arrow.left"
            onAction={props.onBack}
          />
        )}
      </HStack>
      <HStack id="summary-sources">
        {props.source.sources.map((source) => (
          <Form.Checkbox
            key={source.providerId}
            id={`summary-source-${source.providerId}`}
            label={source.providerName}
            value={props.selectedProviderIds.has(source.providerId)}
            onChange={(selected) => props.onSourceChange(source.providerId, selected)}
          />
        ))}
      </HStack>
      <Form.Dropdown
        id="summary-role"
        title="Role"
        value={props.roleId}
        options={SUMMARY_ROLES.map(({ id, name }) => ({ value: id, title: name }))}
        onChange={(value) => props.onRoleChange(value as SummaryRoleId)}
      />
      <Form.Dropdown
        id="context-rounds"
        title="Context rounds"
        value={String(props.contextRounds)}
        options={CONTEXT_OPTIONS}
        onChange={(value) => props.onContextRoundsChange(Number(value))}
      />
      <Form.Checkbox
        id="reasoning-visible"
        label="Show reasoning"
        value={props.reasoningVisible}
        onChange={props.onReasoningVisibleChange}
      />
      <Form.TextField
        id="summary-requirement"
        title="Additional requirement"
        value={props.requirement}
        onChange={props.onRequirementChange}
      />
      {!configured && (
        <Text
          id="summary-ai-recovery"
          value={props.aiStatus?.recovery ?? "Configure Atlas AI first."}
        >
          {props.aiStatus?.recovery ?? "Configure Atlas AI first."}
        </Text>
      )}
      {truncatedNames.length > 0 && (
        <Text
          id="summary-truncation-warning"
          value={`Truncated for Atlas AI: ${truncatedNames.join(", ")}`}
        >
          {`Truncated for Atlas AI: ${truncatedNames.join(", ")}`}
        </Text>
      )}
      <HStack id="summary-generation-actions">
        {canGenerate && (
          <Action
            id="generate-summary"
            title="Generate"
            icon="sparkles"
            onAction={props.onGenerate}
          />
        )}
        {props.streaming && (
          <Action
            id="stop-summary"
            title="Stop"
            icon="stop.circle"
            onAction={props.onStop}
          />
        )}
      </HStack>
    </VStack>
  );
}
