import { expect, test } from "nsh/test";
import { untilOf } from "../shared/until";

const now = new Date(2026, 11, 25, 15, 10).getTime();
const at = (text: string) => {
  const found = untilOf(text, now);
  return found === null ? null : (found - now) / 60_000;
};
test("多久", () => {
  expect(["45", "2小时", "1h 30m", "半小时", "1.5 小时", "90 min", "一个半小时"].map(at)).toEqual([45, 120, 90, 30, 90, 90, null]);
  expect(["", "0", "abc", "3 只猫", "99999"].map(at)).toEqual([null, null, null, null, null]);
});
test("到几点", () => {
  expect(["18:00", "到下午6点半", "6pm", "15:00"].map(at)).toEqual([170, 200, 170, 23 * 60 + 50]);
  expect(at("25:00")).toBe(null);
});
