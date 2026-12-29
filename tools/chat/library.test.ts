import { expect, test } from "nsh/test";
import { spanOf } from "./spans";
test("对话按今天、最近七天、更早分", () => {
  const now = new Date(2026, 11, 28, 0, 30).getTime();
  expect(spanOf(now - 60_000, now)).toBe(0);
  expect(spanOf(now - 3_600_000, now)).toBe(1);
  expect(spanOf(new Date(2026, 11, 22, 0, 0).getTime(), now)).toBe(1);
  expect(spanOf(new Date(2026, 11, 21, 23, 59).getTime(), now)).toBe(2);
});
