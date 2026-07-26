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
  cancelModePlan,
  clearInputPlan,
  enableModePlan,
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
import {
  assertBroadcastMode,
  type BroadcastMode,
  type BroadcastPreparationOptions,
} from "../workflows/modes.js";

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

export interface PromptAssignment {
  readonly target: PaneTarget;
  readonly prompt: string;
}

export interface BroadcastPrepareOptions {
  readonly label?: string;
  readonly mode?: BroadcastMode;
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
  private readonly activatedPaneIds = new Set<string>();
  private mode: BroadcastMode = "normal";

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
    this.activatedPaneIds.clear();
    this.mode = "normal";
  }

  setDraft(draft: string): void {
    this.dispatch({ type: "draft-changed", draft });
  }

  async prepare(
    prompt: string,
    targets: readonly PaneTarget[],
    options: BroadcastPrepareOptions = {},
  ): Promise<void> {
    return this.prepareAssignments(
      targets.map((target) => ({ target, prompt })),
      {
        label: options.label ?? prompt,
        mode: options.mode ?? "normal",
      },
    );
  }

  async prepareAssignments(
    assignments: readonly PromptAssignment[],
    options: BroadcastPreparationOptions,
  ): Promise<void> {
    assertBroadcastMode(options.mode);
    if (!options.label.trim()) throw new Error("empty-label");
    if (assignments.length < 1 || assignments.length > 4) {
      throw new Error("invalid-target-count");
    }
    if (assignments.some(({ prompt }) => !prompt.trim())) {
      throw new Error("empty-prompt");
    }
    const targets = assignments.map(({ target }) => target);
    const activationPlans = options.mode === "normal"
      ? []
      : targets.map((target) => enableModePlan(target, options.mode));

    const token = this.tokenFactory();
    const controller = new AbortController();
    this.controller = controller;
    this.filledPaneIds.clear();
    this.activatedPaneIds.clear();
    this.mode = options.mode;
    this.dispatch({
      type: "prepare-started",
      token,
      prompt: options.label,
      targets,
    });

    const activationOutcomes = await Promise.all(activationPlans.map(async (activationPlan) => {
      const target = targets.find(({ paneId }) => paneId === activationPlan.nodeId);
      if (!target) throw new Error(`pane-missing:${activationPlan.nodeId}`);
      const startedAt = Date.now();
      try {
        await this.port.run({ ...activationPlan, signal: controller.signal });
        if (controller.signal.aborted || this.state.token !== token) {
          if (options.mode !== "normal") {
            await this.port.run(cancelModePlan(target, options.mode));
          }
          throw Object.assign(new Error("aborted"), { code: "aborted" });
        }
        this.activatedPaneIds.add(target.paneId);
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

    if (
      this.state.token !== token
      || activationOutcomes.some((outcome) => outcome !== undefined)
    ) {
      await this.clearActivated(targets);
      if (this.state.token === token) {
        this.dispatch({ type: "prepare-failed", token });
      }
      this.controller = undefined;
      this.mode = "normal";
      throw new Error("prepare-failed");
    }

    const outcomes = await Promise.all(assignments.map(async ({ target, prompt }) => {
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
      await Promise.all([
        this.clearFilled(targets),
        this.clearActivated(targets),
      ]);
      this.dispatch({ type: "prepare-failed", token });
      this.controller = undefined;
      this.mode = "normal";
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
    await Promise.all([
      this.clearFilled(targets),
      this.clearActivated(targets),
    ]);
    if (this.state.token === token) {
      this.dispatch({ type: "cancelled", token });
    }
    this.controller = undefined;
    this.filledPaneIds.clear();
    this.activatedPaneIds.clear();
    this.mode = "normal";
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

  private async clearActivated(targets: readonly PaneTarget[]): Promise<void> {
    if (this.mode === "normal") {
      this.activatedPaneIds.clear();
      return;
    }
    const byId = new Map(targets.map((target) => [target.paneId, target]));
    const activated = [...this.activatedPaneIds]
      .map((paneId) => byId.get(paneId))
      .filter((target): target is PaneTarget => Boolean(target));
    await Promise.allSettled(
      activated.map((target) => this.port.run(cancelModePlan(target, this.mode))),
    );
    this.activatedPaneIds.clear();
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
