import { expect, test } from "nsh/test";
import { beside, dayOf, layOut, matching, type Shot, sourceOf } from "./wall";

const now = new Date(2026, 11, 28, 15).getTime();
const one = (path: string, more: Partial<Shot> = {}): Shot => ({ path, at: now, size: 1, video: false, ours: true, width: 1600, height: 1000, ...more });

test("每行铺满，最后一行不硬撑，长图露一部分", () => {
  const shots = [one("a"), one("b"), one("c"), one("d", { width: 400, height: 9000 }), one("e", { at: now - 86_400_000 })];
  const lines = layOut(shots, 1000, 200, 10, now);
  expect(lines.map((l) => ("day" in l ? l.count : l.tiles.map((t) => t.shot.path).join("")))).toEqual([4, "abcd", 1, "e"]);
  const first = lines[1]!;
  if (!("tiles" in first)) throw new Error("应该是一行图");
  expect(Math.round(first.tiles.reduce((sum, t) => sum + t.width, 0) + 30)).toBe(1000);
  expect(first.height <= 200).toBe(true);
  expect(Math.round(first.tiles[3]!.width)).toBe(Math.round(first.height * 0.45));
  expect(lines[3]).toMatchObject({ height: 200, tiles: [{ width: 320 }] });
  const more = layOut(["a", "b", "c", "d"].map((p) => one(p)), 900, 200, 10, now);
  expect(more[2]).toMatchObject({ height: (more[1] as { height: number }).height });
  expect(layOut([one("x", { width: 0, height: 0 })], 100, 200, 10, now)[1]).toMatchObject({ height: 100 / 1.5 });
});
test("上下走到横向最近的一张", () => {
  const lines = layOut(["a", "b", "c", "d", "e"].map((p) => one(p)), 900, 200, 10, now);
  expect(beside(lines, "a", 1, 10)).toBe("d");
  expect(beside(lines, "c", 1, 10)).toBe("e");
  expect(beside(lines, "e", -1, 10)).toBe("b");
  expect(beside(lines, "a", -1, 10)).toBe("a");
});
test("来源、日期、找字", () => {
  expect(sourceOf(one("/p/长截图 2026-12-28 15.00.00 2.png"))).toBe("长截图");
  expect(sourceOf(one("/p/Scrolling capture 2026-12-28 15.00.00.png"))).toBe("Scrolling capture");
  expect(sourceOf(one("/p/截图 2026-12-28 15.00.00 编的应用 2.png"))).toBe("截图");
  expect(sourceOf(one("/p/猫.png"))).toBe("");
  expect(sourceOf(one("/p/截图 2026-12-28 15.00.00.png", { ours: false }))).toBe("");
  expect(dayOf(new Date(2026, 11, 27, 23, 59).getTime(), now)).toBe("昨天");
  expect(dayOf(new Date(2026, 11, 20).getTime(), now)).toBe("12 月 20 日 周日");
  expect(dayOf(new Date(2025, 0, 2).getTime(), now)).toBe("2025 年 1 月 2 日");
  const all = [one("/p/a.png"), one("/p/B.png")];
  expect(matching(all, { "/p/a.png": "Hello 世界" }, "世界 hello").length).toBe(1);
  expect(matching(all, {}, "b.p").length).toBe(1);
  expect(matching(all, {}, " ").length).toBe(2);
});
