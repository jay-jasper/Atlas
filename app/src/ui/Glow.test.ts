import { expect, test } from "nsh/test";
import { newlyWaiting } from "./Glow";

test("只有刚开始等的才亮，一直在等的不重复亮", () => {
  const all = [{ tool: "a", id: "1", waiting: true }, { tool: "a", id: "2" }, { tool: "b", id: "1", waiting: true }];
  expect(newlyWaiting(new Set(), all)).toEqual(["a/1", "b/1"]);
  expect(newlyWaiting(new Set(["a/1"]), all)).toEqual(["b/1"]);
  expect(newlyWaiting(new Set(["a/1", "b/1"]), all)).toEqual([]);
});
