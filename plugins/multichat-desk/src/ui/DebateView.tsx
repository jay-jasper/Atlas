import React, { useEffect, useState } from "react";
import {
  Action,
  Form,
  HStack,
  Stack,
  Text,
} from "@atlas/api";
import {
  PROVIDERS,
  providerById,
} from "../providers/catalog.js";
import {
  PROVIDER_IDS,
  type ProviderId,
} from "../providers/schema.js";
import type { PaneTarget } from "../state/model.js";
import type {
  DebateState,
} from "../workflows/debate.js";
import { Pane } from "./Pane.js";
import { PaneGrid } from "./PaneGrid.js";

export interface DebateViewController {
  snapshot(): DebateState;
  targetSnapshot(): readonly PaneTarget[];
  subscribe(listener: (state: DebateState) => void): () => void;
  restore(): Promise<boolean>;
  start(
    topic: string,
    rounds: number,
    targets: readonly PaneTarget[],
  ): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  retry(): Promise<void>;
  stop(): Promise<void>;
  reset(): Promise<void>;
  dispose(): Promise<void>;
}

interface DebateViewProps {
  readonly controller: DebateViewController;
  readonly initialProviderIds: readonly ProviderId[];
  readonly onBack: () => void;
  readonly onGenerateVerdict: (
    state: DebateState,
    targets: readonly PaneTarget[],
  ) => void;
}

const ROUND_OPTIONS = Array.from({ length: 10 }, (_, index) => ({
  value: String(index + 1),
  title: `${index + 1}`,
}));

function providerPair(values: readonly ProviderId[]): [ProviderId, ProviderId] {
  const selected: ProviderId[] = [];
  for (const value of [...values, ...PROVIDER_IDS]) {
    if (!selected.includes(value)) selected.push(value);
    if (selected.length === 2) break;
  }
  return [selected[0]!, selected[1]!];
}

function run(action: () => Promise<void>): void {
  void action().catch(() => {});
}

export function DebateView({
  controller,
  initialProviderIds,
  onBack,
  onGenerateVerdict,
}: DebateViewProps) {
  const [state, setState] = useState(() => controller.snapshot());
  const [providerIds, setProviderIds] = useState<[ProviderId, ProviderId]>(
    () => providerPair(initialProviderIds),
  );
  const [topic, setTopic] = useState(state.topic);
  const [rounds, setRounds] = useState(state.totalRounds);

  useEffect(() => controller.subscribe(setState), [controller]);
  useEffect(() => {
    void controller.restore().then((restored) => {
      if (!restored) return;
      const targets = controller.targetSnapshot();
      if (targets.length === 2) {
        setProviderIds(providerPair(targets.map(({ providerId }) => providerId)));
      }
      const restoredState = controller.snapshot();
      setTopic(restoredState.topic);
      setRounds(restoredState.totalRounds);
    }).catch(() => {});
  }, [controller]);

  const targets: [PaneTarget, PaneTarget] = providerIds.map((providerId, index) => ({
    paneId: `slot-${index}-${providerId}`,
    providerId,
    selectorVersion: providerById(providerId).selectorVersion,
  })) as [PaneTarget, PaneTarget];
  const configurable = state.phase === "idle";
  const completedPairs = new Set(state.turns
    .filter(({ side }) => side === 0)
    .map(({ round }) => round)
    .filter((round) => state.turns.some((speech) =>
      speech.round === round && speech.side === 1
    )));
  const canVerdict = state.phase === "finished" && completedPairs.size > 0;

  function changeProvider(side: 0 | 1, providerId: ProviderId): void {
    if (!configurable || providerId === providerIds[side === 0 ? 1 : 0]) return;
    const next: [ProviderId, ProviderId] = [...providerIds];
    next[side] = providerId;
    setProviderIds(next);
  }

  return (
    <Stack
      id="debate-route"
      spacing={12}
      style={{ fill_width: true, fill_height: true }}
    >
      <HStack id="debate-header">
        {(state.phase === "idle" || state.phase === "finished") && (
          <Action
            id="back-debate-workspace"
            title="Workspace"
            icon="arrow.left"
            onAction={onBack}
          />
        )}
        <Text id="debate-phase" value={state.phase} />
        {state.errorCode && (
          <Text id="debate-error" value={state.errorCode} />
        )}
      </HStack>
      <Form.TextArea
        id="debate-topic"
        title="Debate Topic"
        placeholder="Enter a proposition for the two sides…"
        value={topic}
        onChange={configurable ? setTopic : undefined}
      />
      <HStack id="debate-configuration">
        <Form.Dropdown
          id="debate-affirmative-provider"
          title="Affirmative"
          value={providerIds[0]}
          options={PROVIDERS.filter(({ id }) => id !== providerIds[1])
            .map(({ id, name }) => ({ value: id, title: name }))}
          onChange={configurable
            ? (value) => changeProvider(0, value as ProviderId)
            : undefined}
        />
        <Form.Dropdown
          id="debate-negative-provider"
          title="Negative"
          value={providerIds[1]}
          options={PROVIDERS.filter(({ id }) => id !== providerIds[0])
            .map(({ id, name }) => ({ value: id, title: name }))}
          onChange={configurable
            ? (value) => changeProvider(1, value as ProviderId)
            : undefined}
        />
        <Form.Dropdown
          id="debate-rounds"
          title="Rounds"
          value={String(rounds)}
          options={configurable
            ? ROUND_OPTIONS
            : [ROUND_OPTIONS[Math.max(0, Math.min(9, rounds - 1))]!]}
          onChange={configurable
            ? (value) => setRounds(Number(value))
            : undefined}
        />
      </HStack>
      <HStack id="debate-actions">
        {state.phase === "idle" && (
          <Action
            id="start-debate-run"
            title="Start Debate"
            icon="play.fill"
            onAction={() => run(() => controller.start(topic, rounds, targets))}
          />
        )}
        {state.phase === "running" && (
          <>
            <Action
              id="pause-debate"
              title="Pause"
              icon="pause.fill"
              onAction={() => run(() => controller.pause())}
            />
            <Action
              id="stop-debate"
              title="Stop"
              icon="stop.fill"
              onAction={() => run(() => controller.stop())}
            />
          </>
        )}
        {state.phase === "paused" && (
          <>
            <Action
              id="resume-debate"
              title="Resume"
              icon="play.fill"
              onAction={() => run(() => controller.resume())}
            />
            {state.errorCode && (
              <Action
                id="retry-debate"
                title="Retry Turn"
                icon="arrow.clockwise"
                onAction={() => run(() => controller.retry())}
              />
            )}
            <Action
              id="stop-debate"
              title="Stop"
              icon="stop.fill"
              onAction={() => run(() => controller.stop())}
            />
          </>
        )}
        {state.phase === "finished" && (
          <Action
            id="reset-debate"
            title="New Debate"
            icon="arrow.counterclockwise"
            onAction={() => run(async () => {
              await controller.reset();
              setTopic("");
              setRounds(3);
            })}
          />
        )}
        {canVerdict && (
          <Action
            id="generate-debate-verdict"
            title="Generate Verdict"
            icon="sparkles"
            onAction={() => onGenerateVerdict(state, targets)}
          />
        )}
      </HStack>
      <PaneGrid panes={targets.map((target, slotIndex) => {
        const provider = providerById(target.providerId);
        return (
          <Pane
            key={target.paneId}
            slotIndex={slotIndex}
            provider={provider}
            selectedProviderIds={providerIds}
            locked
            onProviderChange={() => {}}
            onRetry={() => {}}
            onContinue={() => {}}
          />
        );
      })} />
      <Stack
        id="debate-transcript"
        spacing={8}
        style={{
          padding: 12,
          fill_width: true,
          background: "surface",
          corner_radius: 14,
          border_color: "secondary",
          border_width: 1,
        }}
      >
        {state.turns.map((speech) => (
          <Text
            key={`${speech.round}-${speech.side}`}
            id={`debate-speech-${speech.round}-${speech.side}`}
            value={`Round ${speech.round + 1} · ${
              speech.side === 0 ? "Affirmative" : "Negative"
            }\n${speech.speech}`}
          />
        ))}
      </Stack>
    </Stack>
  );
}
