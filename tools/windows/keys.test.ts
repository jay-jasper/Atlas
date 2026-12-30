import { expect, test } from "nsh/test";
import { letters, MAP, walk } from "./keys";

const key = (id: string, keys: string, problem: string | null = null) => ({ id, keys, problem });
test("键位图：没设过的用现成的字母，每个位置都有，不重", () => {
  const all = letters([]);
  expect([all.size, new Set(all.values()).size]).toEqual([MAP.flat().length, MAP.flat().length]);
  expect([all.get("left"), all.get("top-left"), all.get("fill")]).toEqual(["left", "u", "enter"]);
});
test("键位图：跟着用户改过的键；重了的退回字母，字母也被占了就不写", () => {
  const all = letters([key("left", "ctrl+alt+h"), key("next-screen", "ctrl+alt+mod+right"), key("right", "ctrl+alt+right"), key("center", "ctrl+alt+u"), key("fill", "ctrl+alt+1")]);
  expect([all.get("left"), all.get("right"), all.get("next-screen"), all.get("center"), all.get("fill")]).toEqual(["h", "right", "n", "u", "enter"]);
  expect(all.has("top-left")).toBe(false);
});
test("正按着 ⌃⌥ 看的：只写真能按出来的", () => {
  const all = letters([key("left", "ctrl+alt+left"), key("right", "alt+ctrl+right"), key("fill", "ctrl+alt+shift+enter"), key("center", "ctrl+alt+c", "撞了")], true);
  expect([...all]).toEqual([["left", "left"], ["right", "right"]]);
});
test("方向键：先到第一格，边上不动，短的一行停在最后一格", () => {
  const rows = [["a", "b", "c"], [], ["d"], ["e", "f"]];
  expect([walk(rows, null, "down"), walk(rows, "c", "right"), walk(rows, "c", "down"), walk(rows, "d", "up"), walk(rows, "f", "down"), walk([], null, "up")]).toEqual(["a", "c", "d", "a", "f", null]);
});
