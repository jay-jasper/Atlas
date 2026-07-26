import React from "react";
import { act } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import {
  createAtlasRoot,
  type UiNode,
  type UiSink,
} from "@atlas/react-renderer";
import type { AIStatus } from "@atlas/api";
import type {
  SummaryControllerState,
  SummaryGenerateInput,
} from "../src/summaries/controller.js";
import type { SummarySession } from "../src/summaries/models.js";
import {
  SummaryView,
  type SummaryViewController,
  type SummaryViewSource,
} from "../src/ui/SummaryView.js";
import { markdownPages } from "../src/ui/SummaryMessage.js";
import { utf8Length } from "../src/summaries/context.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

describe("summary UI", () => {
  it("renders controls but does not generate on mount", () => {
    const fixture = renderSummary();

    expect(fixture.node("summary-role").value).toBe("comprehensive-best");
    expect(fixture.node("context-rounds").value).toBe("5");
    expect(fixture.node("reasoning-visible").value).toBe(false);
    expect(fixture.controller.calls.some(({ method }) => method === "generate")).toBe(false);
  });

  it("uses a debate verdict role only as the initial selection", () => {
    const fixture = renderSummary({ initialRoleId: "debate-verdict" });

    expect(fixture.node("summary-role").value).toBe("debate-verdict");
    fixture.dispatchDropdown("summary-role", "comprehensive-best");
    expect(fixture.node("summary-role").value).toBe("comprehensive-best");
  });

  it("dispatches explicit generate stop regenerate followup and version actions", () => {
    const fixture = renderSummary({ state: completedSummaryState() });

    fixture.dispatch("generate-summary");
    act(() => fixture.controller.replace(streamingSummaryState()));
    fixture.rerender();
    fixture.dispatch("stop-summary");
    act(() => fixture.controller.replace(completedSummaryState()));
    fixture.rerender();
    fixture.dispatch("regenerate-summary");
    fixture.dispatchText("follow-up-input", "What is uncertain?");
    fixture.dispatch("send-follow-up");
    fixture.dispatch("summary-version-previous");

    expect(fixture.controller.calls.map(({ method }) => method)).toEqual([
      "loadStatus",
      "generate",
      "cancel",
      "regenerate",
      "followUp",
      "selectVersion",
    ]);
  });

  it("keeps every rendered markdown string at or below 48 KiB", () => {
    const fixture = renderSummary({
      state: completedSummaryState("你".repeat(80_000)),
    });

    expect(utf8Length(fixture.node("summary-content").markdown as string))
      .toBeLessThanOrEqual(48 * 1_024);
    expect(fixture.node("summary-page-status").value).toMatch(/1 \/ \d+/);
    expect(markdownPages("").length).toBe(1);
  });

  it("supports source selection and warns about truncated providers", () => {
    const state = completedSummaryState();
    state.truncatedProviderIds = ["chatgpt"];
    const fixture = renderSummary({ state });

    fixture.dispatchToggle("summary-source-chatgpt", false);

    expect(fixture.node("summary-source-chatgpt").value).toBe(false);
    expect(fixture.node("summary-truncation-warning").value).toContain("ChatGPT");
    expect(fixture.find("generate-summary")).toBeUndefined();
  });

  it("shows recovery and disables generation when Atlas AI is unconfigured", () => {
    const fixture = renderSummary({
      state: {
        ...idleSummaryState(),
        aiStatus: {
          configured: false,
          reasoningAvailable: false,
          recovery: "Configure Atlas AI first.",
        },
      },
    });

    expect(fixture.node("summary-ai-recovery").value).toBe("Configure Atlas AI first.");
    expect(fixture.find("generate-summary")).toBeUndefined();
  });

  it("collapses reasoning by default and renders it only when enabled", () => {
    const fixture = renderSummary({ state: completedSummaryState() });

    expect(fixture.find("summary-reasoning")).toBeUndefined();
    fixture.dispatchToggle("reasoning-visible", true);
    expect(fixture.node("summary-reasoning").markdown).toBe("reasoning");
  });

  it("stops auto-follow on older pages and resumes at latest", () => {
    const fixture = renderSummary({
      state: streamingSummaryState("x".repeat(120_000)),
    });
    const initial = fixture.node("summary-page-status").value;

    fixture.dispatch("summary-page-previous");
    const older = fixture.node("summary-page-status").value;
    fixture.dispatch("summary-page-next");

    expect(initial).toMatch(/3 \/ 3/);
    expect(older).toMatch(/2 \/ 3/);
    expect(fixture.node("summary-page-status").value).toMatch(/3 \/ 3/);
  });

  it("labels cancelled partials and exposes retry", () => {
    const fixture = renderSummary({ state: cancelledSummaryState() });

    expect(fixture.node("summary-version-status").value).toBe("cancelled");
    fixture.dispatch("retry-summary");
    expect(fixture.controller.calls.at(-1)?.method).toBe("retry");
  });
});

function renderSummary(
  options: {
    state?: SummaryControllerState;
    initialRoleId?: "debate-verdict";
  } = {},
) {
  const controller = new FakeSummaryController(options.state ?? idleSummaryState());
  const source: SummaryViewSource = {
    sourceConversationId: "conversation-1",
    sourceTurnId: "turn-1",
    title: "Summary",
    question: "question",
    sources: [{
      providerId: "chatgpt",
      providerName: "ChatGPT",
      content: "source",
    }],
  };
  const root = createAtlasRoot(new NoopSink());
  const view = (
    <SummaryView
      controller={controller}
      source={source}
      initialRoleId={options.initialRoleId}
    />
  );
  root.render(view);
  return {
    controller,
    node: (id: string) => node(root.snapshot(), id),
    find: (id: string) => allNodes(root.snapshot()).find((candidate) => candidate.id === id),
    dispatch: (id: string) => root.dispatch({
      kind: "action-invoked",
      id,
      action: id,
    }),
    dispatchText: (id: string, value: string) => root.dispatch({
      kind: "text-changed",
      id,
      value,
    }),
    dispatchToggle: (id: string, value: boolean) => root.dispatch({
      kind: "toggle-changed",
      id,
      value,
    }),
    dispatchDropdown: (id: string, value: string) => root.dispatch({
      kind: "dropdown-changed",
      id,
      value,
    }),
    rerender: () => root.render(view),
  };
}

class FakeSummaryController implements SummaryViewController {
  readonly calls: Array<{ method: string; value?: unknown }> = [];
  private listeners = new Set<(state: SummaryControllerState) => void>();

  constructor(private state: SummaryControllerState) {}

  snapshot() { return this.state; }
  subscribe(listener: (state: SummaryControllerState) => void) {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }
  async loadStatus(): Promise<AIStatus> {
    this.calls.push({ method: "loadStatus" });
    return this.state.aiStatus!;
  }
  async generate(input: SummaryGenerateInput) {
    this.calls.push({ method: "generate", value: input });
  }
  async cancel() { this.calls.push({ method: "cancel" }); }
  async regenerate() { this.calls.push({ method: "regenerate" }); }
  async followUp(value: string) {
    this.calls.push({ method: "followUp", value });
  }
  async retry() { this.calls.push({ method: "retry" }); }
  async selectVersion(messageId: string, versionId: string) {
    this.calls.push({ method: "selectVersion", value: { messageId, versionId } });
  }
  async setContextRounds(value: number) {
    this.calls.push({ method: "setContextRounds", value });
  }
  replace(state: SummaryControllerState) {
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }
}

function idleSummaryState(): SummaryControllerState {
  return {
    status: "idle",
    aiStatus: configuredStatus(),
    cursor: 0,
    truncatedProviderIds: [],
  };
}

function completedSummaryState(content = "answer"): SummaryControllerState {
  return {
    status: "completed",
    aiStatus: configuredStatus(),
    session: summarySession(content, "completed"),
    cursor: 1,
    truncatedProviderIds: [],
  };
}

function streamingSummaryState(content = "partial"): SummaryControllerState {
  return {
    ...completedSummaryState(content),
    status: "streaming",
    activeJobId: "job-1",
    session: summarySession(content, "streaming"),
  };
}

function cancelledSummaryState(): SummaryControllerState {
  return {
    ...completedSummaryState("partial"),
    status: "cancelled",
    session: summarySession("partial", "cancelled"),
  };
}

function summarySession(
  content: string,
  status: "streaming" | "completed" | "cancelled",
): SummarySession {
  return {
    schemaVersion: 1,
    id: "summary-1",
    sourceConversationId: "conversation-1",
    sourceTurnId: "turn-1",
    title: "Summary",
    roleId: "comprehensive-best",
    providerIds: ["chatgpt"],
    createdAt: 1,
    updatedAt: 2,
    contextRounds: 5,
    messages: [{
      id: "user-1",
      role: "user",
      createdAt: 1,
      content: "question",
    }, {
      id: "assistant-1",
      role: "assistant",
      createdAt: 2,
      versions: [
        {
          id: "version-1",
          createdAt: 2,
          engineKind: "byok",
          engineName: "OpenAI",
          content: "old",
          reasoning: "old reasoning",
          status: "completed",
        },
        {
          id: "version-2",
          createdAt: 3,
          engineKind: "byok",
          engineName: "OpenAI",
          content,
          reasoning: "reasoning",
          status,
        },
      ],
      currentVersionId: status === "completed" ? "version-2" : "version-1",
    }],
  };
}

function configuredStatus(): AIStatus {
  return {
    configured: true,
    engineKind: "byok",
    engineName: "OpenAI",
    reasoningAvailable: true,
  };
}

function allNodes(nodeValue: UiNode | undefined): UiNode[] {
  if (!nodeValue) return [];
  return [nodeValue, ...(nodeValue.children ?? []).flatMap(allNodes)];
}

function node(root: UiNode | undefined, id: string): UiNode {
  const found = allNodes(root).find((candidate) => candidate.id === id);
  if (!found) throw new Error(`node-missing:${id}`);
  return found;
}

class NoopSink implements UiSink {
  open() {}
  patch() {}
  close() {}
}
