import React, { useEffect, useRef, useState } from "react";
import { Action, HStack, Text, VStack, WebView, webview } from "@atlas/api";

const providers = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    url: "https://chatgpt.com/",
    expectedHost: "chatgpt.com",
    allowedHosts: ["chatgpt.com", "openai.com"],
  },
  {
    id: "claude",
    name: "Claude",
    url: "https://claude.ai/new",
    expectedHost: "claude.ai",
    allowedHosts: ["claude.ai", "anthropic.com"],
  },
  {
    id: "gemini",
    name: "Gemini",
    url: "https://gemini.google.com/app",
    expectedHost: "gemini.google.com",
    allowedHosts: ["google.com"],
  },
  {
    id: "grok",
    name: "Grok",
    url: "https://grok.com/",
    expectedHost: "grok.com",
    allowedHosts: ["grok.com", "x.ai", "x.com", "twitter.com"],
  },
] as const;

type Provider = (typeof providers)[number];
type ProviderID = Provider["id"];
type Readiness = Record<ProviderID, string>;

const initialReadiness = Object.fromEntries(
  providers.map((provider) => [provider.id, "Not checked"]),
) as Readiness;

function ProviderPane({ provider }: { provider: Provider }) {
  return (
    <VStack id={`${provider.id}-container`}>
      <Text id={`${provider.id}-title`} value={provider.name} />
      <WebView
        id={`${provider.id}-pane`}
        url={provider.url}
        allowedHosts={provider.allowedHosts}
        profile={`multichat-${provider.id}`}
        persistent
      />
    </VStack>
  );
}

export default function Workspace() {
  const [readiness, setReadiness] = useState<Readiness>(initialReadiness);
  const activeRun = useRef<AbortController | undefined>(undefined);

  useEffect(() => () => {
    activeRun.current?.abort();
  }, []);

  async function validatePanes() {
    activeRun.current?.abort();
    const controller = new AbortController();
    activeRun.current = controller;
    setReadiness(Object.fromEntries(
      providers.map((provider) => [provider.id, "Checking…"]),
    ) as Readiness);

    await Promise.all(providers.map(async (provider) => {
      try {
        const result = await webview.run({
          nodeId: `${provider.id}-pane`,
          expectedHost: provider.expectedHost,
          timeoutMs: 15_000,
          signal: controller.signal,
          steps: [
            {
              kind: "wait",
              selectors: ["body"],
            },
            {
              kind: "extract",
              selectors: ["body"],
              format: "text",
            },
          ],
        });
        if (controller.signal.aborted) return;
        const available = result.output?.trim().length ?? 0;
        setReadiness((current) => ({
          ...current,
          [provider.id]: `Ready · ${available} characters visible`,
        }));
      } catch (error) {
        if (controller.signal.aborted) return;
        setReadiness((current) => ({
          ...current,
          [provider.id]: `Unavailable · ${error instanceof Error ? error.message : String(error)}`,
        }));
      }
    }));

    if (activeRun.current === controller) {
      activeRun.current = undefined;
    }
  }

  return (
    <VStack id="multichat-workspace">
      <HStack id="workspace-actions">
        <Action
          id="validate-provider-panes"
          title="Validate Provider Panes"
          icon="checkmark.shield"
          onAction={() => {
            void validatePanes();
          }}
        />
        <Text
          id="phase-note"
          value="Phase 1 checks page readiness only; it never fills or sends prompts."
        />
      </HStack>

      <HStack id="provider-row-top">
        <ProviderPane provider={providers[0]} />
        <ProviderPane provider={providers[1]} />
      </HStack>
      <HStack id="provider-row-bottom">
        <ProviderPane provider={providers[2]} />
        <ProviderPane provider={providers[3]} />
      </HStack>

      <VStack id="readiness-results">
        {providers.map((provider) => (
          <Text
            id={`${provider.id}-readiness`}
            key={provider.id}
            value={`${provider.name}: ${readiness[provider.id]}`}
          />
        ))}
      </VStack>
    </VStack>
  );
}
