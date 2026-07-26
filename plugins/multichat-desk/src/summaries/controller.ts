import {
  ai as liveAI,
  type AIJobBatch,
  type AIStartRequest,
  type AIStatus,
} from "@atlas/api";
import type { HistoryRepository } from "../history/repository.js";
import type { ProviderId } from "../providers/schema.js";
import {
  buildSummaryContext,
  type SummaryContextRound,
  type SummarySource,
} from "./context.js";
import type {
  SummaryMessage,
  SummarySession,
  SummaryVersion,
} from "./models.js";
import type { SummaryRole } from "./roles.js";

export interface SummaryGenerateInput {
  readonly sourceConversationId: string;
  readonly sourceTurnId: string;
  readonly title: string;
  readonly role: SummaryRole;
  readonly question: string;
  readonly sources: readonly SummarySource[];
  readonly requirement: string;
  readonly contextRounds: number;
}

export interface SummaryHistoryPort {
  saveSummary(session: SummarySession): Promise<void>;
}

export interface SummaryControllerDependencies {
  ai: Pick<typeof liveAI, "status" | "start" | "next" | "cancel">;
  history: Pick<HistoryRepository, "saveSummary"> | SummaryHistoryPort;
  now(): number;
  createId(): string;
}

export interface SummaryControllerState {
  status: "idle" | "starting" | "streaming" | "completed" | "cancelled" | "failed";
  aiStatus?: AIStatus;
  session?: SummarySession;
  activeJobId?: string;
  cursor: number;
  truncatedProviderIds: ProviderId[];
  errorCode?: string;
}

const MAX_REQUEST_BYTES = 192 * 1_024;
const CHECKPOINT_BYTES = 16 * 1_024;
const CHECKPOINT_MS = 2_000;

export class SummaryController {
  private state: SummaryControllerState = {
    status: "idle",
    cursor: 0,
    truncatedProviderIds: [],
  };
  private readonly listeners = new Set<(state: SummaryControllerState) => void>();
  private pollTask?: Promise<void>;
  private runToken = 0;
  private activeVersionId?: string;
  private bytesSinceCheckpoint = 0;
  private lastCheckpointAt = 0;
  private baseInput?: SummaryGenerateInput;
  private lastRequest?: AIStartRequest;
  private disposed = false;

  constructor(private readonly dependencies: SummaryControllerDependencies) {}

  snapshot(): SummaryControllerState {
    return this.state;
  }

  subscribe(listener: (state: SummaryControllerState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  async loadStatus(): Promise<AIStatus> {
    const status = await this.dependencies.ai.status();
    this.state.aiStatus = status;
    this.emit();
    return status;
  }

  async generate(input: SummaryGenerateInput): Promise<void> {
    this.ensureUsable();
    this.ensureIdle();
    validateContextRounds(input.contextRounds);
    const aiStatus = await this.loadStatus();
    if (!aiStatus.configured) throw new Error("ai-not-configured");
    const context = buildSummaryContext({
      role: input.role,
      question: input.question,
      sources: input.sources,
      requirement: input.requirement,
      rounds: [],
      maxBytes: MAX_REQUEST_BYTES,
    });
    const timestamp = this.dependencies.now();
    const user: SummaryMessage = {
      id: this.dependencies.createId(),
      role: "user",
      createdAt: timestamp,
      content: frozenSourceSnapshot(input),
    };
    const assistant: SummaryMessage = {
      id: this.dependencies.createId(),
      role: "assistant",
      createdAt: timestamp,
      versions: [],
    };
    this.state = {
      status: "starting",
      aiStatus,
      session: {
        schemaVersion: 1,
        id: this.dependencies.createId(),
        sourceConversationId: input.sourceConversationId,
        sourceTurnId: input.sourceTurnId,
        title: input.title,
        roleId: input.role.id,
        providerIds: input.sources.map(({ providerId }) => providerId),
        createdAt: timestamp,
        updatedAt: timestamp,
        contextRounds: input.contextRounds,
        messages: [user, assistant],
      },
      cursor: 0,
      truncatedProviderIds: context.truncatedProviderIds,
    };
    this.baseInput = input;
    this.emit();
    await this.startVersion(assistant, context.request);
  }

  async regenerate(): Promise<void> {
    this.ensureUsable();
    this.ensureIdle();
    const session = requiredSession(this.state);
    const assistant = latestAssistant(session);
    if (!this.lastRequest) throw new Error("summary-request-missing");
    await this.startVersion(assistant, this.lastRequest);
  }

  async followUp(content: string): Promise<void> {
    this.ensureUsable();
    this.ensureIdle();
    if (this.state.status !== "completed") {
      throw new Error("summary-follow-up-unavailable");
    }
    if (!content.trim()) throw new Error("summary-empty-follow-up");
    const session = requiredSession(this.state);
    const baseInput = this.baseInput;
    if (!baseInput) throw new Error("summary-source-missing");
    const messages = session.messages;
    const initialAssistant = messages.find(({ role }) => role === "assistant");
    const initialContent = initialAssistant
      ? selectedCompletedVersion(initialAssistant)?.content
      : undefined;
    const rounds = completedFollowUpRounds(messages);
    const context = buildSummaryContext({
      role: baseInput.role,
      question: baseInput.question,
      sources: baseInput.sources,
      requirement: baseInput.requirement,
      initialAssistantMessage: initialContent,
      rounds,
      currentUserMessage: content,
      contextRounds: session.contextRounds,
      maxBytes: MAX_REQUEST_BYTES,
    });
    const timestamp = this.dependencies.now();
    const user: SummaryMessage = {
      id: this.dependencies.createId(),
      role: "user",
      createdAt: timestamp,
      content,
    };
    const assistant: SummaryMessage = {
      id: this.dependencies.createId(),
      role: "assistant",
      createdAt: timestamp,
      versions: [],
    };
    session.messages.push(user, assistant);
    session.updatedAt = timestamp;
    this.state.truncatedProviderIds = context.truncatedProviderIds;
    this.emit();
    await this.startVersion(assistant, context.request);
  }

  async retry(): Promise<void> {
    this.ensureUsable();
    this.ensureIdle();
    const session = requiredSession(this.state);
    const assistant = latestAssistant(session);
    const latest = assistant.versions?.at(-1);
    if (!latest || (latest.status !== "failed" && latest.status !== "cancelled")) {
      throw new Error("summary-retry-unavailable");
    }
    if (!this.lastRequest) throw new Error("summary-request-missing");
    await this.startVersion(assistant, this.lastRequest);
  }

  async selectVersion(messageId: string, versionId: string): Promise<void> {
    const session = requiredSession(this.state);
    const message = session.messages.find(({ id }) => id === messageId);
    if (
      message?.role !== "assistant"
      || !message.versions?.some(({ id }) => id === versionId)
    ) {
      throw new Error("summary-version-missing");
    }
    message.currentVersionId = versionId;
    session.updatedAt = this.dependencies.now();
    this.emit();
    await this.checkpoint();
  }

  async setContextRounds(value: number): Promise<void> {
    this.ensureIdle();
    validateContextRounds(value);
    const session = requiredSession(this.state);
    session.contextRounds = value;
    session.updatedAt = this.dependencies.now();
    this.emit();
    await this.checkpoint();
  }

  async cancel(): Promise<void> {
    const jobId = this.state.activeJobId;
    if (!jobId || !this.activeVersionId) return;
    this.runToken += 1;
    this.state.activeJobId = undefined;
    try {
      await this.dependencies.ai.cancel(jobId);
    } finally {
      await this.finishActive("cancelled");
    }
  }

  async settled(): Promise<void> {
    await this.pollTask;
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    await this.cancel();
    await this.settled();
    this.disposed = true;
    this.listeners.clear();
  }

  private async startVersion(
    assistant: SummaryMessage,
    request: AIStartRequest,
  ): Promise<void> {
    this.state.status = "starting";
    this.state.errorCode = undefined;
    this.emit();
    const timestamp = this.dependencies.now();
    try {
      const start = await this.dependencies.ai.start(request);
      const version: SummaryVersion = {
        id: this.dependencies.createId(),
        createdAt: timestamp,
        engineKind: start.engineKind,
        engineName: start.engineName,
        content: "",
        reasoning: "",
        status: "streaming",
      };
      assistant.versions ??= [];
      assistant.versions.push(version);
      if (!assistant.currentVersionId) assistant.currentVersionId = version.id;
      this.activeVersionId = version.id;
      this.lastRequest = structuredClone(request);
      this.state.status = "streaming";
      this.state.activeJobId = start.jobId;
      this.state.cursor = start.cursor;
      this.bytesSinceCheckpoint = 0;
      this.lastCheckpointAt = this.dependencies.now();
      requiredSession(this.state).updatedAt = timestamp;
      this.emit();
      await this.checkpoint();
      const token = ++this.runToken;
      this.pollTask = this.poll(token, start.jobId);
    } catch (error) {
      this.state.status = "failed";
      this.state.errorCode = codeFrom(error, "ai-start-failed");
      this.emit();
      throw error;
    }
  }

  private async poll(token: number, jobId: string): Promise<void> {
    try {
      while (
        token === this.runToken
        && this.state.activeJobId === jobId
        && this.activeVersionId
      ) {
        const batch = await this.dependencies.ai.next(jobId, this.state.cursor);
        if (token !== this.runToken || this.state.activeJobId !== jobId) return;
        if (batch.jobId !== jobId) {
          await this.dependencies.ai.cancel(jobId);
          await this.finishActive("failed", "ai-job-mismatch");
          return;
        }
        this.applyBatch(batch);
        if (this.shouldCheckpoint()) await this.checkpoint();
        this.emit();
        if (batch.terminal) {
          await this.finishActive(
            batch.terminal.state,
            batch.terminal.errorCode,
          );
          return;
        }
      }
    } catch (error) {
      if (token === this.runToken && this.state.activeJobId === jobId) {
        await this.finishActive("failed", codeFrom(error, "ai-poll-failed"));
      }
    }
  }

  private applyBatch(batch: AIJobBatch): void {
    const version = this.activeVersion();
    for (const event of batch.events) {
      if (event.sequence <= this.state.cursor) continue;
      if (event.kind === "content") version.content += event.text;
      else version.reasoning += event.text;
      this.bytesSinceCheckpoint += new TextEncoder().encode(event.text).length;
      this.state.cursor = event.sequence;
    }
    this.state.cursor = Math.max(this.state.cursor, batch.cursor);
    requiredSession(this.state).updatedAt = this.dependencies.now();
  }

  private shouldCheckpoint(): boolean {
    return this.bytesSinceCheckpoint >= CHECKPOINT_BYTES
      || (
        this.bytesSinceCheckpoint > 0
        && this.dependencies.now() - this.lastCheckpointAt >= CHECKPOINT_MS
      );
  }

  private async finishActive(
    terminal: "completed" | "cancelled" | "failed",
    errorCode?: string,
  ): Promise<void> {
    const version = this.activeVersion();
    version.status = terminal;
    version.errorCode = errorCode;
    const assistant = assistantContaining(
      requiredSession(this.state),
      version.id,
    );
    if (terminal === "completed") {
      assistant.currentVersionId = version.id;
    } else {
      assistant.currentVersionId = assistant.versions
        ?.filter(({ status, id }) => status === "completed" && id !== version.id)
        .at(-1)?.id ?? version.id;
    }
    this.state.status = terminal;
    this.state.errorCode = errorCode;
    this.state.activeJobId = undefined;
    this.activeVersionId = undefined;
    requiredSession(this.state).updatedAt = this.dependencies.now();
    this.emit();
    await this.checkpoint();
  }

  private activeVersion(): SummaryVersion {
    const session = requiredSession(this.state);
    const id = this.activeVersionId;
    if (!id) throw new Error("summary-version-missing");
    for (const message of session.messages) {
      const version = message.versions?.find((candidate) => candidate.id === id);
      if (version) return version;
    }
    throw new Error("summary-version-missing");
  }

  private async checkpoint(): Promise<void> {
    const session = this.state.session;
    if (!session) return;
    try {
      await this.dependencies.history.saveSummary(session);
      this.bytesSinceCheckpoint = 0;
      this.lastCheckpointAt = this.dependencies.now();
    } catch {
      this.state.errorCode = "history-save-failed";
      this.emit();
    }
  }

  private ensureIdle(): void {
    if (this.state.activeJobId) throw new Error("ai-busy");
  }

  private ensureUsable(): void {
    if (this.disposed) throw new Error("summary-controller-disposed");
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.state);
  }
}

function requiredSession(state: SummaryControllerState): SummarySession {
  if (!state.session) throw new Error("summary-session-missing");
  return state.session;
}

function latestAssistant(session: SummarySession): SummaryMessage {
  const message = session.messages.filter(({ role }) => role === "assistant").at(-1);
  if (!message) throw new Error("summary-assistant-missing");
  return message;
}

function assistantContaining(
  session: SummarySession,
  versionId: string,
): SummaryMessage {
  const message = session.messages.find(
    ({ versions }) => versions?.some(({ id }) => id === versionId),
  );
  if (!message) throw new Error("summary-assistant-missing");
  return message;
}

function selectedCompletedVersion(
  message: SummaryMessage,
): SummaryVersion | undefined {
  const selected = message.versions?.find(({ id }) => id === message.currentVersionId);
  return selected?.status === "completed" ? selected : undefined;
}

function completedFollowUpRounds(
  messages: readonly SummaryMessage[],
): SummaryContextRound[] {
  const rounds: SummaryContextRound[] = [];
  for (let index = 2; index + 1 < messages.length; index += 2) {
    const user = messages[index];
    const assistant = messages[index + 1];
    const selected = selectedCompletedVersion(assistant);
    if (
      user.role === "user"
      && typeof user.content === "string"
      && assistant.role === "assistant"
      && selected
    ) {
      rounds.push({
        id: assistant.id,
        user: user.content,
        assistant: selected.content,
      });
    }
  }
  return rounds;
}

function validateContextRounds(value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > 20) {
    throw new Error("summary-context-rounds");
  }
}

function codeFrom(error: unknown, fallback: string): string {
  if (
    error
    && typeof error === "object"
    && "code" in error
    && typeof error.code === "string"
  ) {
    return error.code;
  }
  if (error instanceof Error && /^[a-z0-9-]+$/.test(error.message)) {
    return error.message;
  }
  return fallback;
}

function frozenSourceSnapshot(input: SummaryGenerateInput): string {
  return JSON.stringify({
    schemaVersion: 1,
    question: input.question,
    sources: input.sources,
    requirement: input.requirement,
  });
}
