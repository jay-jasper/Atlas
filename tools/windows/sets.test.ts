import type { OpenWindow, Rect } from "atlas-sdk";
import { expect, test } from "nsh/test";
import { assign, capture, sayDone, type Slot } from "./sets";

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
  expect(sayDone({ moved: 2, missed })).toBe("2 个放好了。应用1：没开；应用2：没开；还有 1 个，在“布局”页里看");
});
