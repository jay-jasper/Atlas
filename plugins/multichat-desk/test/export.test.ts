import { describe, expect, it } from "vitest";
import type {
  SaveHandle,
  SaveResult,
  SaveStart,
} from "@atlas/api";
import {
  conversationMarkdown,
  saveMarkdownReport,
  summaryMarkdown,
  type MarkdownSaveHost,
} from "../src/history/export.js";
import type {
  ConversationRecord,
  ConversationTurn,
} from "../src/history/models.js";
import type { SummarySession } from "../src/summaries/models.js";
import { utf8Length } from "../src/summaries/context.js";

describe("history Markdown export", () => {
  it("exports current versions in ordered chunks without private metadata", async () => {
    const host = new FakeFiles();
    const markdown = summaryMarkdown(summaryExportFixture(), false);

    const result = await saveMarkdownReport(host, "report.md", markdown, false);

    expect(result).toEqual({ cancelled: false, fileName: "report.md" });
    expect(host.savedText()).toContain("# Summary title");
    expect(host.savedText()).toContain("## ChatGPT");
    expect(host.savedText()).toContain("## 综合最佳");
    expect(host.savedText()).toContain("### Follow-up");
    expect(host.savedText()).not.toContain("unselected");
    expect(host.savedText()).not.toContain("private reasoning");
    expect(host.savedText()).not.toContain("apiKey");
    expect(host.savedText()).not.toContain("/Users/");
    expect(host.savedText()).not.toContain("?secret=");
    expect(host.appendCalls.every(({ chunk }) => (
      utf8Length(chunk) <= 64 * 1_024
    ))).toBe(true);
    expect(host.indices()).toEqual(host.indices().map((_, index) => index));
  });

  it("includes reasoning only when explicitly requested", () => {
    const withoutReasoning = summaryMarkdown(summaryExportFixture(), false);
    const withReasoning = summaryMarkdown(summaryExportFixture(), true);

    expect(withoutReasoning).not.toContain("private reasoning");
    expect(withReasoning).toContain("### Reasoning");
    expect(withReasoning).toContain("private reasoning");
  });

  it("exports conversation turns and collected answers only", () => {
    const markdown = conversationMarkdown(conversationExportFixture());

    expect(markdown).toContain("## Original question");
    expect(markdown).toContain("## ChatGPT");
    expect(markdown).toContain("collected answer");
    expect(markdown).toContain("### Follow-up");
    expect(markdown).not.toContain("raw-provider-error");
  });

  it("treats save-panel cancellation as a normal result", async () => {
    const host = new FakeFiles();
    host.cancelPanel = true;

    await expect(saveMarkdownReport(host, "report.md", "content", false))
      .resolves.toEqual({ cancelled: true });
    expect(host.appendCalls).toHaveLength(0);
  });

  it("cancels the transaction after an append failure", async () => {
    const host = new FakeFiles();
    host.failAppend = true;

    await expect(saveMarkdownReport(host, "report.md", "content", false))
      .rejects.toThrow("append-failed");
    expect(host.cancelledIds).toEqual(["save-1"]);
  });
});

class FakeFiles implements MarkdownSaveHost {
  readonly appendCalls: Array<{ id: string; index: number; chunk: string }> = [];
  readonly cancelledIds: string[] = [];
  cancelPanel = false;
  failAppend = false;
  private request?: SaveStart;

  async beginSave(request: SaveStart): Promise<SaveHandle | undefined> {
    this.request = request;
    return this.cancelPanel ? undefined : { id: "save-1" };
  }

  async appendSave(id: string, index: number, chunk: string): Promise<void> {
    if (this.failAppend) throw new Error("append-failed");
    this.appendCalls.push({ id, index, chunk });
  }

  async finishSave(): Promise<SaveResult> {
    expect(utf8Length(this.savedText())).toBe(this.request?.totalBytes);
    return { fileName: "report.md" };
  }

  async cancelSave(id: string): Promise<void> {
    this.cancelledIds.push(id);
  }

  savedText(): string {
    return this.appendCalls.map(({ chunk }) => chunk).join("");
  }

  indices(): number[] {
    return this.appendCalls.map(({ index }) => index);
  }
}

function summaryExportFixture(): SummarySession {
  return {
    schemaVersion: 1,
    id: "summary-1",
    sourceConversationId: "conversation-deleted",
    sourceTurnId: "turn-deleted",
    title: "Summary title",
    roleId: "comprehensive-best",
    providerIds: ["chatgpt"],
    createdAt: Date.UTC(2026, 6, 1),
    updatedAt: Date.UTC(2026, 6, 2),
    contextRounds: 5,
    messages: [
      {
        id: "message-source",
        role: "user",
        createdAt: Date.UTC(2026, 6, 1),
        content: JSON.stringify({
          schemaVersion: 1,
          question: "Original question",
          sources: [{
            providerId: "chatgpt",
            providerName: "ChatGPT",
            content: "source answer https://example.com/path?secret=value /Users/lee/private apiKey=secret",
          }],
          requirement: "",
        }),
      },
      {
        id: "message-summary",
        role: "assistant",
        createdAt: Date.UTC(2026, 6, 1),
        versions: [
          {
            id: "version-unselected",
            createdAt: Date.UTC(2026, 6, 1),
            engineKind: "byok",
            engineName: "OpenAI",
            content: "unselected",
            reasoning: "unselected reasoning",
            status: "completed",
          },
          {
            id: "version-current",
            createdAt: Date.UTC(2026, 6, 1),
            engineKind: "byok",
            engineName: "OpenAI",
            content: "current synthesis",
            reasoning: "private reasoning",
            status: "completed",
          },
        ],
        currentVersionId: "version-current",
      },
      {
        id: "message-follow-up",
        role: "user",
        createdAt: Date.UTC(2026, 6, 2),
        content: "What changed?",
      },
      {
        id: "message-follow-up-answer",
        role: "assistant",
        createdAt: Date.UTC(2026, 6, 2),
        versions: [{
          id: "version-follow-up",
          createdAt: Date.UTC(2026, 6, 2),
          engineKind: "byok",
          engineName: "OpenAI",
          content: "follow-up answer",
          reasoning: "",
          status: "completed",
        }],
        currentVersionId: "version-follow-up",
      },
    ],
  };
}

function conversationExportFixture(): {
  conversation: ConversationRecord;
  turns: ConversationTurn[];
} {
  return {
    conversation: {
      schemaVersion: 1,
      id: "conversation-1",
      title: "Conversation title",
      providerIds: ["chatgpt"],
      createdAt: Date.UTC(2026, 6, 1),
      updatedAt: Date.UTC(2026, 6, 2),
      turns: [
        { id: "turn-1", startedAt: Date.UTC(2026, 6, 1) },
        { id: "turn-2", startedAt: Date.UTC(2026, 6, 2) },
      ],
    },
    turns: [
      {
        schemaVersion: 1,
        id: "turn-1",
        conversationId: "conversation-1",
        prompt: "Original question",
        startedAt: Date.UTC(2026, 6, 1),
        responses: [{
          providerId: "chatgpt",
          status: "collected",
          content: "collected answer",
        }, {
          providerId: "claude",
          status: "failed",
          errorCode: "raw-provider-error",
        }],
      },
      {
        schemaVersion: 1,
        id: "turn-2",
        conversationId: "conversation-1",
        prompt: "Follow-up question",
        startedAt: Date.UTC(2026, 6, 2),
        responses: [{
          providerId: "chatgpt",
          status: "collected",
          content: "follow-up collected answer",
        }],
      },
    ],
  };
}
