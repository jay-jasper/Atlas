import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SUMMARY_ROLE_ID,
  SUMMARY_ROLES,
  parsePromptAsset,
} from "../src/summaries/roles.js";

describe("summary roles", () => {
  it("exposes the four immutable roles in approved order", () => {
    expect(SUMMARY_ROLES.map(({ id, name, schemaVersion }) => ({
      id,
      name,
      schemaVersion,
    }))).toEqual([
      { id: "comprehensive-best", name: "综合最佳", schemaVersion: 1 },
      { id: "fact-checker", name: "裁判找茬", schemaVersion: 1 },
      { id: "debate-verdict", name: "辩论裁决", schemaVersion: 1 },
      { id: "final-draft", name: "成稿汇总", schemaVersion: 1 },
    ]);
    expect(DEFAULT_SUMMARY_ROLE_ID).toBe("comprehensive-best");
    expect(SUMMARY_ROLES.every(
      (role) => role.systemPrompt.includes("# Output Format"),
    )).toBe(true);
    expect(Object.isFrozen(SUMMARY_ROLES)).toBe(true);
    expect(SUMMARY_ROLES.every(Object.isFrozen)).toBe(true);
  });

  it("preserves the pinned upstream prompt bodies byte for byte", () => {
    expect(Object.fromEntries(SUMMARY_ROLES.map((role) => [
      role.name,
      createHash("sha256").update(role.systemPrompt).digest("hex"),
    ]))).toEqual({
      综合最佳: "b48e34cd2c67278f1fbbf9ef987ae3b189cf06321bda413166410e5a86d3169d",
      裁判找茬: "7375581635c1da658890687988f80fa7a6bf790182abe5fb1618666be69ed812",
      辩论裁决: "6bfbe79c30cde5d3b4378069628c0a279d70cbb67ced491067554f17796858d1",
      成稿汇总: "5fc65366fccb9ea30f5eb9b719c9ba17280c782a2b882a01fe321bd2af374c7a",
    });
  });

  it("rejects malformed or remapped prompt assets", () => {
    expect(() => parsePromptAsset({})).toThrow("summary-role-asset");
    expect(() => parsePromptAsset({
      upstreamId: "1",
      id: "fact-checker",
      name: "综合最佳",
      description: "description",
      schemaVersion: 1,
      systemPrompt: "# Output Format",
    })).toThrow("summary-role-id");
  });
});
