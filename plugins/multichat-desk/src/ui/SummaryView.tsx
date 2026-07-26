import React, { useEffect, useMemo, useState } from "react";
import {
  Action,
  Form,
  HStack,
  VStack,
} from "@atlas/api";
import type { ProviderId } from "../providers/schema.js";
import type {
  SummaryControllerState,
  SummaryGenerateInput,
} from "../summaries/controller.js";
import type { SummarySource } from "../summaries/context.js";
import { summaryRoleById, type SummaryRoleId } from "../summaries/roles.js";
import { SummaryMessage } from "./SummaryMessage.js";
import { SummaryToolbar } from "./SummaryToolbar.js";

export interface SummaryViewSource {
  readonly sourceConversationId: string;
  readonly sourceTurnId: string;
  readonly title: string;
  readonly question: string;
  readonly sources: readonly SummarySource[];
}

export interface SummaryViewController {
  snapshot(): SummaryControllerState;
  subscribe(listener: (state: SummaryControllerState) => void): () => void;
  loadStatus(): Promise<unknown>;
  generate(input: SummaryGenerateInput): Promise<void>;
  cancel(): Promise<void>;
  regenerate(): Promise<void>;
  followUp(content: string): Promise<void>;
  retry(): Promise<void>;
  selectVersion(messageId: string, versionId: string): Promise<void>;
  setContextRounds(value: number): Promise<void>;
}

export function SummaryView({
  controller,
  source,
  initialRoleId = "comprehensive-best",
  onBack,
}: {
  readonly controller: SummaryViewController;
  readonly source: SummaryViewSource;
  readonly initialRoleId?: SummaryRoleId;
  readonly onBack?: () => void;
}) {
  const [state, setState] = useState(() => controller.snapshot());
  const [selectedProviderIds, setSelectedProviderIds] = useState<Set<ProviderId>>(
    () => new Set(source.sources.map(({ providerId }) => providerId)),
  );
  const [roleId, setRoleId] = useState<SummaryRoleId>(initialRoleId);
  const [contextRounds, setContextRounds] = useState(5);
  const [reasoningVisible, setReasoningVisible] = useState(false);
  const [requirement, setRequirement] = useState("");
  const [followUp, setFollowUp] = useState("");
  const assistant = state.session?.messages
    .filter(({ role }) => role === "assistant")
    .at(-1);
  const versions = assistant?.versions ?? [];
  const preferredVersionIndex = useMemo(() => {
    if (versions.length === 0) return 0;
    if (state.status === "streaming" || state.status === "failed" || state.status === "cancelled") {
      return versions.length - 1;
    }
    const selected = versions.findIndex(({ id }) => id === assistant?.currentVersionId);
    return selected >= 0 ? selected : versions.length - 1;
  }, [assistant?.currentVersionId, state.status, versions.length]);
  const [versionIndex, setVersionIndex] = useState(preferredVersionIndex);

  useEffect(() => controller.subscribe(setState), [controller]);
  useEffect(() => {
    void controller.loadStatus().catch(() => {});
  }, [controller]);
  useEffect(() => {
    setVersionIndex(preferredVersionIndex);
  }, [preferredVersionIndex]);

  function run(action: () => Promise<void>): void {
    void action().catch(() => {});
  }

  function selectVersion(next: number): void {
    if (!assistant || !versions[next]) return;
    setVersionIndex(next);
    run(() => controller.selectVersion(assistant.id, versions[next].id));
  }

  const selectedSources = source.sources.filter(
    ({ providerId }) => selectedProviderIds.has(providerId),
  );
  const version = versions[Math.min(versionIndex, Math.max(0, versions.length - 1))];
  const completed = version?.status === "completed";

  return (
    <VStack id="summary-view">
      <SummaryToolbar
        source={source}
        selectedProviderIds={selectedProviderIds}
        roleId={roleId}
        contextRounds={contextRounds}
        reasoningVisible={reasoningVisible}
        requirement={requirement}
        aiStatus={state.aiStatus}
        streaming={state.status === "streaming" || state.status === "starting"}
        truncatedProviderIds={state.truncatedProviderIds}
        onSourceChange={(providerId, selected) => {
          setSelectedProviderIds((current) => {
            const next = new Set(current);
            if (selected) next.add(providerId);
            else next.delete(providerId);
            return next;
          });
        }}
        onRoleChange={setRoleId}
        onContextRoundsChange={(value) => {
          setContextRounds(value);
          if (state.session) run(() => controller.setContextRounds(value));
        }}
        onReasoningVisibleChange={setReasoningVisible}
        onRequirementChange={setRequirement}
        onGenerate={() => run(() => controller.generate({
          ...source,
          role: summaryRoleById(roleId),
          sources: selectedSources,
          requirement,
          contextRounds,
        }))}
        onStop={() => run(() => controller.cancel())}
        onBack={onBack}
      />
      {version && assistant && (
        <SummaryMessage
          version={version}
          reasoningVisible={reasoningVisible}
          streaming={state.status === "streaming" && version.id === versions.at(-1)?.id}
          hasPreviousVersion={versionIndex > 0}
          hasNextVersion={versionIndex + 1 < versions.length}
          onPreviousVersion={() => selectVersion(versionIndex - 1)}
          onNextVersion={() => selectVersion(versionIndex + 1)}
        />
      )}
      <HStack id="summary-terminal-actions">
        {completed && (
          <Action
            id="regenerate-summary"
            title="Regenerate"
            onAction={() => run(() => controller.regenerate())}
          />
        )}
        {(version?.status === "failed" || version?.status === "cancelled") && (
          <Action
            id="retry-summary"
            title="Retry"
            onAction={() => run(() => controller.retry())}
          />
        )}
      </HStack>
      {completed && (
        <VStack id="summary-follow-up">
          <Form.TextField
            id="follow-up-input"
            title="Follow up"
            value={followUp}
            onChange={setFollowUp}
          />
          {followUp.trim() && (
            <Action
              id="send-follow-up"
              title="Send follow-up"
              onAction={() => {
                const value = followUp;
                setFollowUp("");
                run(() => controller.followUp(value));
              }}
            />
          )}
        </VStack>
      )}
    </VStack>
  );
}
