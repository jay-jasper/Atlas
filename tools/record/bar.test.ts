import type { BarItem } from "atlas-sdk";
import { expect, test } from "nsh/test";
import { menuOf } from "./bar";
const o = { mic: "m1", camera: "", sound: true, fps: 60, wait: 3, after: "edit", what: "area" as const, area: null };
const flat = (all: BarItem[]): Exclude<BarItem, string>[] => all.flatMap((one) => (typeof one === "string" ? [] : [one, ...flat(one.items ?? [])]));
test("菜单每一项都有图标，正用着的打勾", () => {
  const found = { mics: [{ id: "m1", name: "内建" }], cameras: [] };
  for (const all of [menuOf(o, found, false), menuOf(o, undefined, false), menuOf(o, found, true)]) {
    expect(flat(all).filter((one) => !one.symbol)).toEqual([]);
    expect(all.filter((one) => typeof one === "string" && one !== "-")).toEqual([]);
  }
  expect(flat(menuOf(o, found, false)).filter((one) => one.on).map((one) => one.id)).toEqual(["mic m1", "camera ", "sound"]);
  expect(flat(menuOf(o, found, true)).map((one) => one.command)).toEqual(["stop", "pause", "mark", "restart", "drop", "studio"]);
});
