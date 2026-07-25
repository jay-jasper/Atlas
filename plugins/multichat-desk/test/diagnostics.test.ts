import { describe, expect, it } from "vitest";
import { createDiagnostic } from "../src/automation/diagnostics.js";

describe("MultiChat diagnostics", () => {
  it("constructs a strict metadata-only record", () => {
    const sensitive = [
      "secret prompt",
      "private answer",
      "<div>private html</div>",
      "https://chatgpt.com/c/secret?token=value",
      "cookie=session-secret",
      "Bearer credential-secret",
    ];
    const error = Object.assign(new Error(sensitive.join(" ")), {
      code: "webview-selector-missing",
      payload: sensitive,
    });

    const record = createDiagnostic({
      timestamp: 123,
      pluginVersion: "0.2.0",
      providerId: "chatgpt",
      selectorVersion: 17,
      operation: "collect",
      completedSteps: 2,
      durationMs: 450,
      error,
    });

    expect(record).toEqual({
      timestamp: 123,
      pluginVersion: "0.2.0",
      providerId: "chatgpt",
      selectorVersion: 17,
      operation: "collect",
      completedSteps: 2,
      durationMs: 450,
      errorCode: "webview-selector-missing",
    });
    const serialized = JSON.stringify(record);
    for (const value of sensitive) expect(serialized).not.toContain(value);
  });
});
