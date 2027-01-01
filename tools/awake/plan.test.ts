import type { BarItem } from "atlas-sdk";
import { expect, test } from "nsh/test";
import manifest from "./atlas.json";
import { barNow, brief, type Kept, menuOf, moved } from "./plan";

const flat = (all: BarItem[]) => all.flatMap((one) => (typeof one === "string" ? [] : [one]));
test("还剩多久写得短，到最后一分钟也不写 0", () => {
  expect([0, 1, 60_000, 60_001, 59 * 60_000, 60 * 60_000, 65 * 60_000].map((ms) => brief(ms).replace(/[^\d ]/g, "").trim().split(/\s+/).join(":"))).toEqual(["1", "1", "1", "2", "59", "1:0", "1:5"]);
});
test("开着和没开的图标不一样，有时间的才写时间", () => {
  expect(barNow(null, 0, 0).parts).toBe(undefined);
  expect(barNow({}, 0, 0).parts?.length).toBe(1);
  expect(barNow({ until: 60_000 }, 0, 0).parts?.length).toBe(2);
});
test("菜单每一项都有图标，命令清单里都有，正用着的才打勾", () => {
  const ids = manifest.commands.map((c) => c.id);
  const states: [Kept | null, number][] = [[null, 0], [{}, 1], [{ until: 9 }, 0], [{ downloads: true }, 1], [{ plugged: true }, 1]];
  for (const [now, ticks] of states) {
    const all = flat(menuOf(now));
    expect(all.filter((one) => !one.symbol || !ids.includes(one.command!))).toEqual([]);
    expect(all.filter((one) => one.on).length).toBe(ticks);
  }
  expect(manifest.menuBar.menu.filter((one) => typeof one !== "string" && !one.symbol)).toEqual([]);
});
test("滚轮：一格五分钟，往下最少留五分钟，不够五分钟的不会变长，往上最多一天", () => {
  const MIN = 60_000;
  const at = (left: number, steps: number) => moved(left * MIN, steps, 0) / MIN;
  expect([at(60, 1), at(60, -2), at(60, -50), at(3, -1), at(60, 9999), at(3000, 1)]).toEqual([65, 50, 5, 3, 1440, 3000]);
});
