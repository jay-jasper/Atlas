import { describe, expect, it } from "vitest";
import {
  buildDebatePrompt,
  resolveDebateStage,
} from "../src/workflows/debate-prompts.js";

describe("debate prompts", () => {
  it("maps one, two, and three rounds to opening, argument, and closing", () => {
    expect(resolveDebateStage(0, 1)).toBe("opening");
    expect([0, 1].map((round) => resolveDebateStage(round, 2)))
      .toEqual(["opening", "closing"]);
    expect([0, 1, 2].map((round) => resolveDebateStage(round, 3)))
      .toEqual(["opening", "arguing", "closing"]);
  });

  it("includes topic, round, side, and 300-character guidance for alternating roles", () => {
    const affirmative = buildDebatePrompt({
      topic: "AI should be regulated",
      round: 1,
      side: 0,
      totalRounds: 3,
      opposingSpeech: "Regulation blocks innovation.",
    });
    const negative = buildDebatePrompt({
      topic: "AI should be regulated",
      round: 1,
      side: 1,
      totalRounds: 3,
      opposingSpeech: "Safety requires accountability.",
    });

    for (const prompt of [affirmative, negative]) {
      expect(prompt).toContain("AI should be regulated");
      expect(prompt).toContain("第 2 轮");
      expect(prompt).toContain("共 3 轮");
      expect(prompt).toContain("300 字以内");
      expect(prompt).toContain('"""');
    }
    expect(affirmative).toContain("正方");
    expect(affirmative).toContain("反方的发言");
    expect(negative).toContain("反方");
    expect(negative).toContain("正方的发言");
  });

  it("uses pinned opening and closing wording without requiring a prior speech", () => {
    const opening = buildDebatePrompt({
      topic: "topic",
      round: 0,
      side: 0,
      totalRounds: 1,
      opposingSpeech: "",
    });
    expect(opening).toContain("明确核心立场");
    expect(opening).not.toContain('"""');

    const closing = buildDebatePrompt({
      topic: "topic",
      round: 1,
      side: 1,
      totalRounds: 2,
      opposingSpeech: "",
    });
    expect(closing).toContain("结辩");
    expect(closing).toContain("不要引入全新论点");
  });
});
