import type { OpenWindow, Rect } from "atlas-sdk";
import { expect, test } from "nsh/test";
import { assign, capture, reshape, sayDone, type Slot, swap } from "./sets";

const w = (id: number, app: string, title: string, bounds: Rect = [0, 25, 100, 100], screen = 0): OpenWindow => ({ id, app, name: app, title, bounds, screen });
const slot = (app: string, title = ""): Slot => ({ app, name: app, title, screen: "A", frame: [0, 0, 1, 1] });

test("记下来的是占所在屏幕的比例", () => {
  const screens = [{ id: "A", frame: [0, 0, 1440, 900] as Rect, area: [0, 25, 1440, 875] as Rect }, { id: "B", frame: [1440, 0, 1000, 1000] as Rect, area: [1440, 0, 1000, 1000] as Rect }];
  expect(capture([w(1, "a", "甲", [720, 25, 720, 875]), w(2, "b", "乙", [1690, 500, 500, 500], 1), w(3, "c", "", [0, 0, 1, 1], 5)], screens).map((s) => [s.screen, ...s.frame])).toEqual([["A", 0.5, 0, 0.5, 1], ["B", 0.25, 0.5, 0.5, 0.5]]);
});
test("先配标题一样的，再按顺序，任意窗口拿剩下最前面的", () => {
  const open = [w(1, "x", "别的"), w(2, "a", "第二篇"), w(3, "a", "第一篇"), w(4, "y", "")];
  const ids = (slots: Slot[]) => assign(slots, open).map((one) => one?.id);
  expect(ids([slot(""), slot("a", "第一篇"), slot("a", "改过名"), slot("")])).toEqual([1, 3, 2, 4]);
  expect(ids([slot("a", "新"), slot("a", "第二篇"), slot("a"), slot("z")])).toEqual([3, 2, undefined, undefined]);
});
test("没放好的写出是谁、为什么，太多就说还有几个", () => {
  const missed = [1, 2, 3].map((at) => ({ at, slot: { ...slot("a"), name: `应用${at}` }, why: "没开" }));
  expect(sayDone({ moved: 2, missed })).toBe("已放置 2 个。应用1：没开；应用2：没开；还有 1 个，可在“布局”页面查看");
});
test("拖一格的边：贴着的跟着让；不挨着的、别的屏的不动；挤得太小就不让了", () => {
  const at = (app: string, frame: Rect, screen = "A"): Slot => ({ ...slot(app), frame, screen });
  const all = [at("a", [0, 0, 0.6, 1]), at("b", [0.6, 0, 0.4, 0.5]), at("c", [0.6, 0.5, 0.4, 0.5]), at("d", [0.6, 0, 0.4, 1], "B")];
  expect(reshape(all, 0, [0, 0, 0.75, 1]).map((s) => s.frame)).toEqual([[0, 0, 0.75, 1], [0.75, 0, 0.25, 0.5], [0.75, 0.5, 0.25, 0.5], [0.6, 0, 0.4, 1]]);
  expect(reshape(all, 1, [0.5, 0, 0.5, 0.5]).map((s) => s.frame[2])).toEqual([0.5, 0.5, 0.4, 0.4]);
  expect(reshape(all, 1, [0.6, 0, 0.4, 0.75])[2]!.frame).toEqual([0.6, 0.75, 0.4, 0.25]);
  expect(reshape(all, 0, [0, 0, 1, 1])[1]!.frame).toEqual([0.6, 0, 0.4, 0.5]);
});
test("对调的是应用，格子留在原处", () => {
  const all = [{ ...slot("a", "甲"), frame: [0, 0, 0.5, 1] as Rect }, { ...slot("b", "乙"), frame: [0.5, 0, 0.5, 1] as Rect, screen: "B" }];
  expect(swap(all, 0, 1).map((s) => [s.app, s.title, s.screen, s.frame[0]])).toEqual([["b", "乙", "A", 0], ["a", "甲", "B", 0.5]]);
});
