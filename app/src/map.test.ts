import { expect, test } from "nsh/test";
import { type AtlasMap, moveIsland, place, remove, shown, step, stops } from "./map";

const build = (...items: [string, string][]) => items.reduce<AtlasMap>((m, [c, i]) => place(m, c, i), []);

test("卸载再装回来，岛和图标都在原位", () => {
  const map = build(["text", "clip"], ["desktop", "left"], ["desktop", "right"], ["color", "pick"]);
  const without = remove(remove(map, "left"), "clip");
  expect(shown(without).map((i) => [i.slot, i.category])).toEqual([[1, "desktop"], [2, "color"]]);
  expect(shown(without)[0]!.icons).toEqual([null, "right"]);
  expect(place(place(without, "desktop", "max"), "text", "clip")).toEqual([
    { category: "text", icons: ["clip"] },
    { category: "desktop", icons: ["max", "right"] },
    { category: "color", icons: ["pick"] },
  ]);
});

test("同一条命令不会放两次", () => {
  const map = build(["text", "clip"]);
  expect(place(map, "text", "clip")).toBe(map);
});

test("超过 6 个时外面留 5 个", () => {
  const six = build(...["a", "b", "c", "d", "e", "f"].map((i): [string, string] => ["t", i]));
  expect(shown(six)[0]).toEqual({ slot: 0, category: "t", icons: ["a", "b", "c", "d", "e", "f"], more: 0 });
  const eight = place(place(six, "t", "g"), "t", "h");
  expect(shown(eight)[0]).toEqual({ slot: 0, category: "t", icons: ["a", "b", "c", "d", "e"], more: 3 });
});

test("岛可以挪到空格子，也可以互换", () => {
  const map = build(["a", "1"], ["b", "2"]);
  const far = moveIsland(map, 0, 4);
  expect(shown(far).map((i) => [i.slot, i.category])).toEqual([[1, "b"], [4, "a"]]);
  expect(place(far, "c", "3")[0]?.category).toBe("c");
  expect(shown(moveIsland(map, 0, 1)).map((i) => i.category)).toEqual(["b", "a"]);
  expect(moveIsland(map, 5, 0)).toBe(map);
});

test("方向键按位置移动", () => {
  const map = build(["a", "a1"], ["a", "a2"], ["a", "a3"], ["a", "a4"], ["b", "b1"], ["c", "c1"], ["d", "d1"]);
  const all = stops(map);
  const walk = (from: string | null, ...to: Parameters<typeof step>[2][]) => to.reduce((at, d) => step(all, at, d), from);
  expect(walk(null, "down")).toBe("a1");
  expect(walk("a1", "right", "right", "right", "right")).toBe("c1");
  expect(walk("a1", "down")).toBe("a4");
  expect(walk("a4", "down")).toBe("d1");
  expect(walk("d1", "down")).toBe("d1");
  expect(walk("d1", "up", "up", "up")).toBe("a1");
  expect(walk("b1", "left")).toBe("a3");
  expect(step([], null, "down")).toBe(null);
});

test("收起来的也能选中", () => {
  const map = build(...["a", "b", "c", "d", "e", "f", "g"].map((i): [string, string] => ["t", i]));
  expect(stops(map).map((s) => s.id)).toEqual(["a", "b", "c", "d", "e", "more:t"]);
});
