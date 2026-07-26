import { describe, expect, it } from "vitest";
import type { UserSelectedFile } from "@atlas/api";
import type {
  WebViewAutomationPlan,
  WebViewAutomationResult,
} from "../src/automation/plans.js";
import type { PaneTarget } from "../src/state/model.js";
import {
  UploadController,
  type UploadAutomationPort,
  type UploadFilesPort,
} from "../src/workflows/uploads.js";

const targets: PaneTarget[] = [
  { paneId: "slot-0-chatgpt", providerId: "chatgpt", selectorVersion: 17 },
  { paneId: "slot-1-gemini", providerId: "gemini", selectorVersion: 17 },
];

const selected: UserSelectedFile = {
  handle: "11111111-1111-4111-8111-111111111111",
  name: "brief.pdf",
  contentType: "application/pdf",
  size: 4_096,
};

class FakeFiles implements UploadFilesPort {
  constructor(private readonly file: UserSelectedFile | undefined) {}
  async pick() { return this.file; }
}

class FakeAutomation implements UploadAutomationPort {
  readonly plans: WebViewAutomationPlan[] = [];
  fail = new Set<string>();

  async run(plan: WebViewAutomationPlan): Promise<WebViewAutomationResult> {
    this.plans.push(plan);
    if (this.fail.has(plan.nodeId)) {
      throw Object.assign(new Error("upload failed"), { code: "upload-failed" });
    }
    return { nodeId: plan.nodeId, completedSteps: plan.steps.length };
  }
}

describe("UploadController", () => {
  it("treats picker cancellation as an idle no-op", async () => {
    const automation = new FakeAutomation();
    const controller = new UploadController({
      files: new FakeFiles(undefined),
      automation,
    });

    await controller.pickAndUpload(targets);

    expect(controller.snapshot()).toEqual({ phase: "idle", panes: {} });
    expect(automation.plans).toHaveLength(0);
  });

  it("uploads the same opaque handle and preserves partial outcomes", async () => {
    const automation = new FakeAutomation();
    automation.fail.add(targets[1].paneId);
    const controller = new UploadController({
      files: new FakeFiles(selected),
      automation,
    });

    await controller.pickAndUpload(targets);

    expect(automation.plans).toHaveLength(2);
    expect(automation.plans.map((plan) => plan.steps[0])).toEqual([
      expect.objectContaining({ kind: "uploadFile", fileHandle: selected.handle }),
      expect.objectContaining({ kind: "uploadFile", fileHandle: selected.handle }),
    ]);
    expect(controller.snapshot()).toMatchObject({
      phase: "partial",
      file: selected,
      panes: {
        [targets[0].paneId]: { status: "uploaded" },
        [targets[1].paneId]: { status: "failed", errorCode: "upload-failed" },
      },
    });
  });

  it("retries only requested failed panes", async () => {
    const automation = new FakeAutomation();
    automation.fail.add(targets[1].paneId);
    const controller = new UploadController({
      files: new FakeFiles(selected),
      automation,
    });
    await controller.pickAndUpload(targets);
    automation.fail.clear();

    await controller.retry([targets[1].paneId]);

    expect(automation.plans.map(({ nodeId }) => nodeId)).toEqual([
      targets[0].paneId,
      targets[1].paneId,
      targets[1].paneId,
    ]);
    expect(controller.snapshot().phase).toBe("completed");
    expect(controller.snapshot().panes[targets[1].paneId]).toEqual({
      status: "uploaded",
    });
  });
});
