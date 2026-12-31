import { expect, test } from "nsh/test";
import { claudeLines, codexLines, cost, dayOf, names, type Place } from "./logs";
import { levelIn } from "./status";

const AT = "2026-12-20T04:00:00.000Z";
const DAY = dayOf(new Date(AT));
test("Claude：一行一条，编号一样的留给数据库去比", () => {
  const row = (out: number, more: object = {}) => ({ type: "assistant", timestamp: AT, requestId: "r", "message.id": "m", "message.model": "x", "message.usage.input_tokens": 3, "message.usage.output_tokens": out, "message.usage.cache_creation_input_tokens": 9, "message.usage.cache_creation.ephemeral_1h_input_tokens": 4, ...more });
  expect(claudeLines([row(1), row(7)], "f 0")).toEqual([["m r", DAY, "x", 3, 5, 4, 0, 1], ["m r", DAY, "x", 3, 5, 4, 0, 7]]);
  expect(claudeLines([row(1, { "message.id": undefined, requestId: undefined })], "f 0")[0]![0]).toBe("f 0 0");
  expect(claudeLines([row(1, { type: "user" }), row(1, { "message.model": "<synthetic>" }), row(1, { timestamp: "坏的" }), { type: "assistant", timestamp: AT, "message.model": "x" }], "f")).toEqual([]);
});
test("Codex：同一个数报几遍只算一次，接着读还记得", () => {
  const count = (total: number, input: number, more: object = {}) => ({ type: "event_msg", timestamp: AT, "payload.type": "token_count", "payload.info.last_token_usage": { input_tokens: input, cached_input_tokens: 10, output_tokens: 2 }, "payload.info.total_token_usage.total_tokens": total, ...more });
  const place: Place = { model: "", total: 0 };
  const first = codexLines([count(5, 11), { type: "turn_context", "payload.model": "gpt-x" }, count(100, 60), count(100, 60)], place);
  expect(first.lines).toEqual([[`codex ${DAY} codex`, DAY, "codex", 1, 0, 0, 10, 2], [`codex ${DAY} gpt-x`, DAY, "gpt-x", 50, 0, 0, 10, 2]]);
  expect(place).toEqual({ model: "gpt-x", total: 100 });
  expect(codexLines([count(100, 60)], place).lines).toEqual([]);
  const later = "2026-12-20T05:00:00.000Z";
  const limits = (used: number) => ({ "payload.rate_limits": { plan_type: "plus", primary: { used_percent: used, window_minutes: 300, resets_at: 2_000_000_000 }, secondary: null } });
  expect(codexLines([count(100, 0, { ...limits(40), timestamp: later }), count(100, 0, limits(10))], place).limits).toEqual({ at: later, plan: "plus", rows: [{ used: 40, minutes: 300, resets: 2e12 }] });
});
test("找价格", () => {
  expect(names("claude-x-20260101")[1]).toBe("claude-x");
  expect(names("claude-x[1m]")[0]).toBe("claude-x");
  const table = new Map([["anthropic/claude-x", { input: 1, output: 2 }]]);
  expect(cost("claude-x-20260101", { fresh: 1, out: 1, read: 1, write: 0, long: 0 }, table)).toBe(4);
  expect(cost("别的", { fresh: 1, out: 0, read: 0, write: 0, long: 0 }, table)).toBe(undefined);
});
test("状态页只看有关的", () => {
  const page = (status: string, other: string) => ({ components: [{ name: "Claude Code", status }, { name: "Claude for Government", status: other }] });
  expect(levelIn(page("operational", "major_outage"), "claude")).toBe(0);
  expect(levelIn(page("partial_outage", "operational"), "claude")).toBe(2);
  expect(levelIn(page("under_maintenance", "operational"), "claude")).toBe(0);
  expect(levelIn({ components: [{ name: "Codex Web", status: "degraded_performance" }, { name: "CLI", status: "major_outage" }] }, "codex")).toBe(3);
  expect(levelIn("坏的", "claude")).toBe(0);
});
