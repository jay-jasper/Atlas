import { expect, test } from "nsh/test";
import { cron, explain, findTimes, moment, nextRuns, stamp, wall, zoneNamed } from "../shared/times";

const SH = "Asia/Shanghai";
const now = Date.parse("2026-12-25T10:00:00+08:00"); // 周五
const iso = (text: string, local = SH) => findTimes(text, now, local).map((f) => new Date(f.at).toISOString().slice(0, 16));

test("从句子里认出时刻和时区", () => {
  expect(iso("Let’s meet at 3pm EST tomorrow")).toEqual(["2026-12-25T20:00"]); // 纽约这时还是 24 号晚上
  expect(iso("明天下午3点半开会")).toEqual(["2026-12-26T07:30"]);
  expect(iso("北京时间 20:00")).toEqual(["2026-12-25T12:00"]);
  expect(iso("2026-07-01 09:00 New York")).toEqual(["2026-07-01T13:00"]); // 夏令时
  expect(iso("2026-12-25T10:00:00Z")).toEqual(["2026-12-25T10:00"]);
  expect(iso("2026-12-25T10:00:00+0530")).toEqual(["2026-12-25T04:30"]);
  expect(iso("下周一 9:00")).toEqual(["2026-12-28T01:00"]);
  expect(iso("12am UTC")).toEqual(["2026-12-25T00:00"]);
});

test("有歧义的缩写列出候选", () => {
  expect(findTimes("9:00 CST", now, SH).map((f) => f.zone?.zh)).toEqual(["中国标准时间", "美中标准时间"]);
});

test("没有钟点的不认", () => {
  for (const text of ["买 3 个", "版本 1.2.3", "25:00", "99:99", "2026-13-01 9:00", "room 12", ""]) expect(iso(text)).toEqual([]);
});

test("时间戳按位数猜单位", () => {
  expect(stamp("1700000000")).toBe(1_700_000_000_000);
  expect(stamp("1700000000123")).toBe(1_700_000_000_123);
  expect(stamp("1700000000123456789")).toBe(1_700_000_000_123);
  expect(stamp("12345678")).toBe(null);
});

test("钟面时间和时刻互换", () => {
  expect(wall(0, "+08:00").slice(0, 5)).toEqual([1970, 1, 1, 8, 0]);
  expect(new Date(moment([2026, 3, 8, 2, 30, 0], "America/New_York")).toISOString()).toBe("2026-03-08T07:30:00.000Z"); // 跳过的那一小时
  expect(zoneNamed("东京")?.id).toBe("Asia/Tokyo");
  expect(zoneNamed("new york")?.id).toBe("America/New_York");
});

test("cron", () => {
  expect(explain("0 9 * * 1-5", true)).toBe("周一到周五，09:00");
  expect(explain("*/15 * * * *", true)).toBe("每 15 分钟");
  expect(explain("30 2 1 * *", false)).toBe("on day 1 at 02:30");
  expect(cron("60 * * * *")).toBe(null);
  expect(cron("* * * *")).toBe(null);
  expect(cron("a b c d e")).toBe(null);
  expect(nextRuns("0 9 * * 1-5", now, SH, 2).map((t) => new Date(t).toISOString())).toEqual(["2026-12-28T01:00:00.000Z", "2026-12-29T01:00:00.000Z"]);
  expect(nextRuns("0 0 29 2 *", now, SH, 1).map((t) => new Date(t).toISOString())).toEqual(["2028-02-28T16:00:00.000Z"]);
});
