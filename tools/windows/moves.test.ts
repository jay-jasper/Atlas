import type { FrontWindow, Rect } from "atlas-sdk";
import { expect, test } from "nsh/test";
import { landing, leftover, type Memory, otherHalf, placeSaved, plan, previewOf, remember, shortfall, tiles, underneath } from "./moves";
import { fromRectangle } from "./rectangle";

const main: Rect = [0, 34, 2056, 1218];
const side: Rect = [2056, 25, 1920, 1055];
const front = (bounds: Rect, screen = 0): FrontWindow => ({
  id: 1, app: "a.b", name: "甲", bounds, screen, screens: [{ frame: [0, 0, 2056, 1329], area: main }, { frame: [2056, 0, 1920, 1080], area: side }],
});
const after = (bounds: Rect, seen: Memory | undefined, command: string, landed: Rect) => {
  const next = plan(command, front(bounds), seen, 0, 0)!;
  return { next, memory: remember(seen, { before: bounds, bounds: landed, target: landed }, next) };
};

test("连按左半屏：二分之一、三分之二、三分之一，再回来", () => {
  let seen: Memory | undefined;
  let at: Rect = [100, 100, 800, 600];
  const widths = [];
  for (let i = 0; i < 4; i++) {
    const landed: Rect = [0, 34, 1000 + i, 1218 + i * 5];
    const { next, memory } = after(at, seen, "left", landed);
    widths.push(next.frame![2]);
    [seen, at] = [memory, landed];
  }
  expect(widths).toEqual([1 / 2, 2 / 3, 1 / 3, 1 / 2]);
  // 还原回到第一次动它之前
  expect(plan("restore", front(at), seen, 0, 0)!.to).toEqual({ bounds: [100, 100, 800, 600] });
});

test("用户自己拖过以后，从头开始，还原也以新位置为准", () => {
  const { memory } = after([100, 100, 800, 600], undefined, "right", [1028, 34, 1028, 1218]);
  const dragged: Rect = [300, 300, 1028, 700];
  expect(plan("right", front(dragged), memory, 0, 0)!.frame).toEqual([0.5, 0, 0.5, 1]);
  expect(plan("restore", front(dragged), memory, 0, 0)).toBe(null);
  expect(after(dragged, memory, "left", [0, 34, 1028, 1218]).memory.original).toEqual(dragged);
});

test("换屏：摆好的保持摆法，随便放的保持相对位置", () => {
  const { memory } = after([100, 100, 800, 600], undefined, "left", [0, 34, 1028, 1218]);
  expect(plan("next-screen", front([0, 34, 1028, 1218]), memory, 4, 8)!.to).toEqual({ frame: [0, 0, 0.5, 1], gap: 4, margin: 8, screen: 1 });
  // 贴着右下角的，过去也贴着右下角
  expect(plan("next-screen", front([1256, 652, 800, 600]), undefined, 0, 0)!.to).toEqual({ bounds: [3176, 480, 800, 600] });
  // 比那块屏还大的，缩到刚好
  expect(plan("previous-screen", front([0, 34, 2056, 1218]), undefined, 0, 0)!.to).toEqual({ bounds: [2056, 25, 1920, 1055] });
});

test("只有一块屏时不换屏；居中不改大小", () => {
  const one = { ...front([0, 34, 800, 600]), screens: [{ frame: [0, 0, 2056, 1329] as Rect, area: main }] };
  expect(plan("next-screen", one, undefined, 0, 0)).toBe(null);
  expect(plan("center", one, undefined, 0, 0)!.to).toEqual({ bounds: [628, 343, 800, 600] });
});

test("没放到位时说得出差在哪", () => {
  const target: Rect = [0, 34, 685, 1218];
  expect(shortfall({ before: [9, 99, 900, 500], bounds: target, target })).toBe(null);
  expect(shortfall({ before: [9, 99, 900, 500], bounds: [0, 34, 800, 1218], target })).toBe("width");
  expect(shortfall({ before: [9, 99, 900, 500], bounds: [9, 99, 900, 500], target })).toBe("stuck");
  // 终端按整行整列改大小，小一点点不算
  expect(shortfall({ before: [9, 99, 900, 500], bounds: [0, 34, 680, 1210], target })).toBe(null);
});

test("整理：最后一行不满时平分整行，竖屏反过来", () => {
  expect(tiles(3, false)).toEqual([[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 1, 0.5]]);
  expect(tiles(3, true).map((r) => r[2])).toEqual([1 / 3, 1 / 3, 1 / 3]);
  expect(tiles(2, true, false)).toEqual([[0, 0, 1, 0.5], [0, 0.5, 1, 0.5]]);
  expect(tiles(0, false)).toEqual([]);
});

test("贴到半屏后知道另一半在哪", () => {
  expect(otherHalf([0, 34, 1028, 1218], main, 0, 0)).toEqual({ frame: [0.5, 0, 0.5, 1], area: [1028, 34, 1028, 1218] });
  expect(otherHalf([1033, 44, 1013, 1198], main, 10, 10)?.frame).toEqual([0, 0, 0.5, 1]);
  expect(otherHalf([0, 34, 2056, 609], main, 0, 0)?.frame).toEqual([0, 0.5, 1, 0.5]);
  expect(otherHalf([0, 34, 1028, 609], main, 0, 0)).toBe(null);
  expect(otherHalf(main, main, 0, 0)).toBe(null);
});

test("自定义：准确大小按点放，比例按屏幕放", () => {
  const at = front([100, 100, 800, 600], 1);
  expect(placeSaved({ id: "a", title: "", size: [1280, 720], align: [0.5, 1] }, at, 5, 5).to).toEqual({ bounds: [2376, 360, 1280, 720] });
  expect(previewOf({ id: "a", title: "", size: [960, 211], align: [0, 0] }, side)).toEqual([0, 0, 0.5, 0.2]);
});

test("只铺满高度、靠到边上，别的不变", () => {
  const at = front([100, 100, 800, 600]);
  expect(plan("height", at, undefined, 0, 10)!.to).toEqual({ bounds: [100, 44, 800, 1198] });
  expect(plan("move-right", at, undefined, 0, 10)!.to).toEqual({ bounds: [1246, 100, 800, 600] });
});

test("读 Rectangle 的设置", () => {
  const text = JSON.stringify({
    bundleId: "com.knollsoft.Rectangle", version: "90", defaults: { gapSize: { float: 8 } },
    shortcuts: { leftHalf: { keyCode: 123, modifierFlags: 786432 }, maximize: { keyCode: 36, modifierFlags: 1835008 }, topLeftNinth: { keyCode: 1, modifierFlags: 786432 }, center: { keyCode: 8, modifierFlags: 0 } },
  });
  expect(fromRectangle(text)).toEqual({ keys: { left: "ctrl+alt+left", fill: "ctrl+alt+mod+enter" }, skipped: ["topLeftNinth", "center"], gap: 8 });
  expect(fromRectangle("[]")).toBe(null);
  expect(fromRectangle("x")).toBe(null);
});

test("连按可以改成换屏，或者不变", () => {
  const { memory } = after([100, 100, 800, 600], undefined, "left", [0, 34, 1028, 1218]);
  const at = front([0, 34, 1028, 1218]);
  expect(plan("left", at, memory, 4, 8, "screen")!.to).toEqual({ frame: [0, 0, 0.5, 1], gap: 4, margin: 8, screen: 1 });
  expect(plan("left", at, memory, 0, 0, "same")!.frame).toEqual([0, 0, 0.5, 1]);
  // 第一次按不换屏；只有一块屏也不换
  expect(plan("right", at, memory, 0, 0, "screen")!.to).toEqual({ frame: [0.5, 0, 0.5, 1], gap: 0, margin: 0 });
  expect(plan("left", { ...at, screens: at.screens.slice(0, 1) }, memory, 0, 0, "screen")!.to).toEqual({ frame: [0, 0, 0.5, 1], gap: 0, margin: 0 });
});

test("一个个翻过叠着的窗口", () => {
  let all = [1, 2, 3].map((id) => ({ id, bounds: [0, 34, 1028, 1218 - id] as Rect })).concat({ id: 9, bounds: [1028, 34, 1028, 1218] });
  const seen = [];
  for (let i = 0; i < 3; i++) {
    const next = underneath(all[0]!, all)!;
    seen.push(next.id);
    all = [next, ...all.filter((w) => w.id !== next.id)];
  }
  expect(seen).toEqual([3, 2, 1]);
  expect(underneath(all.find((w) => w.id === 9)!, all)).toBe(undefined);
});

test("旁边放着三分之一宽的窗口：右半屏填满剩下的，再按才是半屏", () => {
  const me = front([600, 200, 800, 600]);
  // 间距 12、离边 16：三分之一放好以后的真实位置
  const third = { id: 2, bounds: [16, 50, 669, 1186] as Rect };
  const rest = leftover("right", me, [third], 12, 16)!;
  expect(rest.map((n) => Math.round(n * 100) / 100)).toEqual([0.33, 0, 0.67, 1]);
  const first = plan("right", me, undefined, 12, 16, "size", rest)!;
  expect(first.to).toEqual({ frame: rest, gap: 12, margin: 16 });
  const landed: Rect = [697, 50, 1343, 1186];
  const seen = remember(undefined, { before: me.bounds, bounds: landed, target: landed }, first);
  expect(plan("right", front(landed), seen, 12, 16, "size", rest)!.frame).toEqual([0.5, 0, 0.5, 1]);
  expect(plan("right", front(landed), seen, 12, 16, "same", rest)!.frame).toEqual(rest);
});
test("旁边剩多少：上下也算；被盖住的、没贴满的、正好一半的不算", () => {
  const me = front([600, 200, 800, 600]);
  expect(leftover("top", me, [{ id: 2, bounds: [0, 34 + 812, 2056, 406] }], 0, 0)!.map((n) => Math.round(n * 100) / 100)).toEqual([0, 0, 1, 0.67]);
  const third = { id: 2, bounds: [0, 34, 685, 1218] as Rect };
  expect(leftover("right", me, [{ id: 3, bounds: [40, 300, 900, 700] }, third], 0, 0)).toBe(null);
  expect(leftover("right", me, [{ id: 2, bounds: [0, 34, 685, 700] }], 0, 0)).toBe(null);
  expect(leftover("right", me, [{ id: 2, bounds: [0, 34, 1028, 1218] }], 0, 0)).toBe(null);
  expect(leftover("left", me, [third], 0, 0)).toBe(null);
  expect(leftover("right", { ...me, id: 2 }, [third], 0, 0)).toBe(null);
});
test("影子画在哪：比例的直接用，靠边、居中的照现在的窗口算，去别的屏的没有", () => {
  const at = front([1028, 34, 514, 609]);
  expect(landing("third-left", at)).toEqual([0, 0, 1 / 3, 1]);
  expect(landing("center", at)!.map((n) => Math.round(n * 1000) / 1000)).toEqual([0.375, 0.25, 0.25, 0.5]);
  expect(landing("move-left", at)).toEqual([0, 0, 0.25, 0.5]);
  expect([landing("next-screen", at), landing("restore", at), landing("tile", at)]).toEqual([null, null, null]);
});
