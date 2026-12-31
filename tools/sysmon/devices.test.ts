import { expect, test } from "nsh/test";
import { ago, least, low, order } from "./devices";

const one = (level: number, charging = false) => ({ name: "鼠标", parts: [{ part: "" as const, level }], charging });
test("低了只提醒一次，充上电或回升十个点以上才重新算", () => {
  const told = new Set<string>();
  const says = (level: number, charging = false) => low([one(level, charging)], 20, told).length;
  expect([says(21), says(20), says(12), says(28), says(19), says(31), says(19), says(19, true), says(19)]).toEqual([0, 1, 0, 0, 0, 0, 1, 0, 1]);
  expect(low([one(1)], 0, new Set())).toEqual([]);
});
test("旧的放最后，电少的放前面", () => {
  const seen = (name: string, level: number, minutes: number) => ({ ...one(level), name, at: 1e12 - minutes * 60_000 });
  expect(order([seen("旧", 3, 31), seen("多", 64, 0), seen("少", 18, 29)], 1e12).map((d) => d.name)).toEqual(["少", "多", "旧"]);
  expect([0, 31, 200, 3000].map((m) => ago(1e12 - m * 60_000, 1e12))).toEqual(["刚刚", "31 分钟前", "3 小时前", "2 天前"]);
});
test("只看左右耳机，充电盒不算", () => {
  expect(least({ name: "耳机", parts: [{ part: "left", level: 60 }, { part: "right", level: 45 }, { part: "case", level: 5 }], charging: false })).toBe(45);
});
