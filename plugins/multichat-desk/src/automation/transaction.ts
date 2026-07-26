import { providerById } from "../providers/catalog.js";
import {
  initialWorkspaceState,
  reduceWorkspace,
  type PaneTarget,
  type WorkspaceAction,
  type WorkspaceState,
} from "../state/model.js";
import {
  baselinePlan,
  clearInputPlan,
  inputPlan,
  inputValuePlan,
  sendPlan,
  type WebViewAutomationPlan,
  type WebViewAutomationResult,
} from "./plans.js";
import {
  collectPane,
  type CollectionOptions,
} from "./collection.js";
import {
  createDiagnostic,
  type DiagnosticOperation,
  type DiagnosticRecord,
} from "./diagnostics.js";

export interface AutomationPort {
  run(plan: WebViewAutomationPlan): Promise<WebViewAutomationResult>;
  delay(ms: number, signal: AbortSignal): Promise<void>;
}

export interface BroadcastTransactionOptions {
  readonly tokenFactory?: () => string;
  readonly collectionOptions?: CollectionOptions;
  readonly onDiagnostic?: (record: DiagnosticRecord) => void;
  readonly pluginVersion?: string;
}

function defaultToken(): string {
  return `txn-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
}

function codeFrom(error: unknown): string {
  if (
    error
    && typeof error === "object"
    && "code" in error
    && typeof error.code === "string"
  ) {
    return error.code;
  }
  return "automation-failed";
}

function isMissingSelector(error: unknown): boolean {
  return codeFrom(error) === "webview-selector-missing";
}

export class BroadcastTransaction {
  private state = initialWorkspaceState();
  private readonly listeners = new Set<(state: WorkspaceState) => void>();
  private readonly tokenFactory: () => string;
  private readonly collectionOptions: CollectionOptions;
  private readonly onDiagnostic?: (record: DiagnosticRecord) => void;
  private readonly pluginVersion: string;
  private controller?: AbortController;
  private readonly filledPaneIds = new Set<string>();

  constructor(
    private readonly port: AutomationPort,
    options: BroadcastTransactionOptions = {},
  ) {
    this.tokenFactory = options.tokenFactory ?? defaultToken;
    this.collectionOptions = options.collectionOptions ?? {};
    this.onDiagnostic = options.onDiagnostic;
    this.pluginVersion = options.pluginVersion ?? "0.3.0";
  }

  snapshot(): WorkspaceState {
    return this.state;
  }

  subscribe(listener: (state: WorkspaceState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.controller?.abort();
    this.controller = undefined;
    this.listeners.clear();
    this.filledPaneIds.clear();
  }

  setDraft(draft: string): void {
    this.dispatch({ type: "draft-changed", draft });
  }

  async prepare(prompt: string, targets: readonly PaneTarget[]): Promise<void> {
    const token = this.tokenFactory();
    const controller = new AbortController();
    this.controller = controller;
    this.filledPaneIds.clear();
    this.dispatch({
      type: "prepare-started",
      token,
      prompt,
      targets,
    });

    const outcomes = await Promise.all(targets.map(async (target) => {
      const startedAt = Date.now();
      try {
        let baseline = "";
        try {
          baseline = (await this.port.run(
            baselinePlan(target, controller.signal),
          )).output ?? "";
        } catch (error) {
          if (!isMissingSelector(error)) throw error;
        }
        this.dispatchIfActive({
          type: "pane-updated",
          token,
          paneId: target.paneId,
          phase: "filling",
          baseline,
        });
        await this.port.run(inputPlan(target, prompt, controller.signal));
        this.filledPaneIds.add(target.paneId);
        await this.port.delay(
          providerById(target.providerId).postFillDelayMs,
          controller.signal,
        );
        const actual = (await this.port.run(
          inputValuePlan(target, controller.signal),
        )).output ?? "";
        if (actual !== prompt) {
          throw Object.assign(new Error("input-verification"), {
            code: "input-verification",
          });
        }
        this.dispatchIfActive({
          type: "pane-updated",
          token,
          paneId: target.paneId,
          phase: "prepared",
        });
        return undefined;
      } catch (error) {
        this.emitDiagnostic(target, "prepare", startedAt, error);
        this.dispatchIfActive({
          type: "pane-updated",
          token,
          paneId: target.paneId,
          phase: "fill-failed",
          errorCode: codeFrom(error),
        });
        return error;
      }
    }));

    if (this.state.token !== token) throw new Error("prepare-failed");
    if (outcomes.some((outcome) => outcome !== undefined)) {
      await this.clearFilled(targets);
      this.dispatch({ type: "prepare-failed", token });
      this.controller = undefined;
      throw new Error("prepare-failed");
    }
    this.dispatch({ type: "prepare-completed", token });
  }

  async confirmSend(): Promise<void> {
    const token = this.requiredToken();
    this.dispatch({ type: "send-confirmed", token });
    await this.sendTargets(token, this.state.targets, "send");
  }

  async retryFailed(paneIds: readonly string[]): Promise<void> {
    const token = this.requiredToken();
    const byId = new Map(this.state.targets.map((target) => [target.paneId, target]));
    const targets = paneIds.map((paneId) => {
      const target = byId.get(paneId);
      if (!target) throw new Error(`pane-missing:${paneId}`);
      return target;
    });
    this.dispatch({ type: "retry-send", token, paneIds });
    await this.sendTargets(token, targets, "retry");
  }

  async continueWaiting(paneId: string): Promise<void> {
    const token = this.requiredToken();
    const target = this.state.targets.find((candidate) => candidate.paneId === paneId);
    if (!target) throw new Error(`pane-missing:${paneId}`);
    this.dispatch({ type: "continue-waiting", token, paneId });
    await this.collectTargets(token, [target]);
  }

  async cancel(): Promise<void> {
    const token = this.requiredToken();
    const targets = this.state.targets;
    this.dispatch({ type: "cancel-started", token });
    this.controller?.abort();
    await this.clearFilled(targets);
    if (this.state.token === token) {
      this.dispatch({ type: "cancelled", token });
    }
    this.controller = undefined;
    this.filledPaneIds.clear();
  }

  private async sendTargets(
    token: string,
    targets: readonly PaneTarget[],
    operation: "send" | "retry",
  ): Promise<void> {
    const controller = this.controller ?? new AbortController();
    this.controller = controller;
    await Promise.all(targets.map(async (target) => {
      const startedAt = Date.now();
      try {
        await this.port.run(sendPlan(target, controller.signal));
        this.filledPaneIds.delete(target.paneId);
        this.dispatchIfActive({
          type: "pane-updated",
          token,
          paneId: target.paneId,
          phase: "waiting",
        });
      } catch (error) {
        this.emitDiagnostic(target, operation, startedAt, error);
        this.dispatchIfActive({
          type: "pane-updated",
          token,
          paneId: target.paneId,
          phase: "send-failed",
          errorCode: codeFrom(error),
        });
      }
    }));
    if (this.state.token === token) {
      this.dispatch({ type: "send-settled", token });
    }
    const waitingTargets = targets.filter(
      (target) => this.state.panes[target.paneId]?.phase === "waiting",
    );
    if (waitingTargets.length > 0) {
      await this.collectTargets(token, waitingTargets);
    }
  }

  private async collectTargets(
    token: string,
    targets: readonly PaneTarget[],
  ): Promise<void> {
    const controller = this.controller ?? new AbortController();
    this.controller = controller;
    await Promise.all(targets.map(async (target) => {
      const startedAt = Date.now();
      try {
        const answer = await collectPane(
          this.port,
          target,
          this.state.panes[target.paneId]?.baseline ?? "",
          controller.signal,
          (phase) => this.dispatchIfActive({
            type: "pane-updated",
            token,
            paneId: target.paneId,
            phase,
          }),
          this.collectionOptions,
        );
        this.dispatchIfActive({
          type: "pane-updated",
          token,
          paneId: target.paneId,
          phase: "collected",
          answer,
        });
      } catch (error) {
        this.emitDiagnostic(target, "collect", startedAt, error);
        this.dispatchIfActive({
          type: "pane-updated",
          token,
          paneId: target.paneId,
          phase: "collection-failed",
          errorCode: codeFrom(error),
        });
      }
    }));
    if (
      this.state.token === token
      && (this.state.phase === "collecting" || this.state.phase === "partial")
    ) {
      this.dispatch({ type: "collection-settled", token });
    }
  }

  private async clearFilled(targets: readonly PaneTarget[]): Promise<void> {
    const byId = new Map(targets.map((target) => [target.paneId, target]));
    const filled = [...this.filledPaneIds]
      .map((paneId) => byId.get(paneId))
      .filter((target): target is PaneTarget => Boolean(target));
    await Promise.allSettled(
      filled.map((target) => this.port.run(clearInputPlan(target))),
    );
    this.filledPaneIds.clear();
  }

  private requiredToken(): string {
    if (!this.state.token) throw new Error(`illegal-transition:${this.state.phase}`);
    return this.state.token;
  }

  private emitDiagnostic(
    target: PaneTarget,
    operation: DiagnosticOperation,
    startedAt: number,
    error: unknown,
  ): void {
    if (!this.onDiagnostic) return;
    const completedSteps = (
      error
      && typeof error === "object"
      && "completedSteps" in error
      && typeof error.completedSteps === "number"
    )
      ? error.completedSteps
      : 0;
    this.onDiagnostic(createDiagnostic({
      timestamp: Date.now(),
      pluginVersion: this.pluginVersion,
      providerId: target.providerId,
      selectorVersion: target.selectorVersion,
      operation,
      completedSteps,
      durationMs: Math.max(0, Date.now() - startedAt),
      error,
    }));
  }

  private dispatchIfActive(action: WorkspaceAction): void {
    if ("token" in action && this.state.token !== action.token) return;
    this.dispatch(action);
  }

  private dispatch(action: WorkspaceAction): void {
    this.state = reduceWorkspace(this.state, action);
    for (const listener of this.listeners) listener(this.state);
  }
}
