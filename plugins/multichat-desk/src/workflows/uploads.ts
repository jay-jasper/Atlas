import type {
  PickFileRequest,
  UserSelectedFile,
} from "@atlas/api";
import type {
  WebViewAutomationPlan,
  WebViewAutomationResult,
} from "../automation/plans.js";
import { uploadPlan } from "../automation/plans.js";
import type { PaneTarget } from "../state/model.js";

export type UploadPaneStatus = "pending" | "uploaded" | "failed";

export interface UploadPaneState {
  readonly status: UploadPaneStatus;
  readonly errorCode?: string;
}

export interface UploadState {
  readonly phase: "idle" | "picking" | "uploading" | "partial" | "completed";
  readonly file?: UserSelectedFile;
  readonly panes: Readonly<Record<string, UploadPaneState>>;
}

export interface UploadFilesPort {
  pick(request: PickFileRequest): Promise<UserSelectedFile | undefined>;
}

export interface UploadAutomationPort {
  run(plan: WebViewAutomationPlan): Promise<WebViewAutomationResult>;
}

export interface UploadControllerDependencies {
  readonly files: UploadFilesPort;
  readonly automation: UploadAutomationPort;
}

const PICK_REQUEST: PickFileRequest = {
  allowedContentTypes: [
    "image/*",
    "application/pdf",
    "text/plain",
    "text/markdown",
    "application/json",
    "text/csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
  maxBytes: 16 * 1024 * 1024,
};

function errorCode(error: unknown): string {
  if (
    error
    && typeof error === "object"
    && "code" in error
    && typeof error.code === "string"
  ) {
    return error.code;
  }
  return "upload-failed";
}

export class UploadController {
  private state: UploadState = { phase: "idle", panes: {} };
  private readonly listeners = new Set<(state: UploadState) => void>();
  private readonly targets = new Map<string, PaneTarget>();
  private controller?: AbortController;
  private generation = 0;

  constructor(private readonly dependencies: UploadControllerDependencies) {}

  snapshot(): UploadState {
    return this.state;
  }

  subscribe(listener: (state: UploadState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  async pickAndUpload(targets: readonly PaneTarget[]): Promise<void> {
    if (this.state.phase === "picking" || this.state.phase === "uploading") {
      throw new Error(`upload-busy:${this.state.phase}`);
    }
    if (targets.length < 1 || targets.length > 4) {
      throw new Error("invalid-upload-target-count");
    }
    if (new Set(targets.map(({ paneId }) => paneId)).size !== targets.length) {
      throw new Error("duplicate-upload-target");
    }

    const generation = ++this.generation;
    this.controller?.abort();
    this.controller = new AbortController();
    this.targets.clear();
    for (const target of targets) this.targets.set(target.paneId, target);
    this.update({ phase: "picking", panes: {} });

    const file = await this.dependencies.files.pick(PICK_REQUEST);
    if (generation !== this.generation) return;
    if (!file) {
      this.targets.clear();
      this.controller = undefined;
      this.update({ phase: "idle", panes: {} });
      return;
    }

    this.update({
      phase: "uploading",
      file,
      panes: Object.fromEntries(targets.map(({ paneId }) => [
        paneId,
        { status: "pending" as const },
      ])),
    });
    await this.uploadTargets(targets, file, generation);
  }

  async retry(paneIds: readonly string[]): Promise<void> {
    const file = this.state.file;
    if (!file || this.state.phase !== "partial") {
      throw new Error(`upload-retry-unavailable:${this.state.phase}`);
    }
    const unique = new Set(paneIds);
    if (unique.size < 1 || unique.size !== paneIds.length) {
      throw new Error("invalid-upload-retry-targets");
    }
    const targets = paneIds.map((paneId) => {
      const target = this.targets.get(paneId);
      if (!target || this.state.panes[paneId]?.status !== "failed") {
        throw new Error(`invalid-upload-retry-target:${paneId}`);
      }
      return target;
    });

    const generation = ++this.generation;
    this.controller?.abort();
    this.controller = new AbortController();
    this.update({
      ...this.state,
      phase: "uploading",
      panes: {
        ...this.state.panes,
        ...Object.fromEntries(paneIds.map((paneId) => [
          paneId,
          { status: "pending" as const },
        ])),
      },
    });
    await this.uploadTargets(targets, file, generation);
  }

  cancel(): void {
    this.generation += 1;
    this.controller?.abort();
    this.controller = undefined;
    this.targets.clear();
    this.update({ phase: "idle", panes: {} });
  }

  dispose(): void {
    this.cancel();
    this.listeners.clear();
  }

  private async uploadTargets(
    targets: readonly PaneTarget[],
    file: UserSelectedFile,
    generation: number,
  ): Promise<void> {
    const signal = this.controller?.signal;
    await Promise.all(targets.map(async (target) => {
      try {
        await this.dependencies.automation.run(uploadPlan(target, file.handle, signal));
        if (generation !== this.generation) return;
        this.updatePane(target.paneId, { status: "uploaded" });
      } catch (error) {
        if (generation !== this.generation) return;
        this.updatePane(target.paneId, {
          status: "failed",
          errorCode: errorCode(error),
        });
      }
    }));
    if (generation !== this.generation) return;
    const completed = Object.values(this.state.panes)
      .every(({ status }) => status === "uploaded");
    this.controller = undefined;
    this.update({
      ...this.state,
      phase: completed ? "completed" : "partial",
    });
  }

  private updatePane(paneId: string, pane: UploadPaneState): void {
    this.update({
      ...this.state,
      panes: {
        ...this.state.panes,
        [paneId]: pane,
      },
    });
  }

  private update(state: UploadState): void {
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }
}
