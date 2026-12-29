import { expect, test } from "nsh/test";
import { dayOf, ago, finding, kindOf, placed, searchable } from "./history";

test("认出链接和颜色，混在句子里的不算", () => {
  const kind = (text: string) => kindOf({ kind: "text", text });
  expect(["https://a.com/x?y=1", "mailto:a@b.c", "看 https://a.com", "http://"].map(kind)).toEqual(["link", "link", "text", "text"]);
  expect(["#fff", "#2F6F8F", "rgba(1, 2, 3, 0.5)", "#12345", "#hello"].map(kind)).toEqual(["color", "color", "color", "text", "text"]);
  expect(kindOf({ kind: "file", text: "/a/b" })).toBe("file");
});

test("每个词都要对上，可以只看一类", () => {
  const { sql, params } = finding(" 上海  Safari ", "text");
  expect(params).toEqual(["上海", "safari", "text"]);
  expect(sql.match(/instr\(search, \?\d\)/g)).toEqual(["instr(search, ?1)", "instr(search, ?2)"]);
  expect(sql).toContain("kind = ?3");
  expect(finding("", "all").sql).not.toContain("WHERE");
});

test("自己的窗口里按时间排，置顶的单独看；面板里置顶的在最前", () => {
  expect(finding("", "all").sql).toContain("pinned DESC");
  expect(finding("", "all", true).sql).not.toContain("pinned DESC");
  const pinned = finding("a", "pinned", true);
  expect(pinned.sql).toContain("pinned = 1");
  expect(pinned.params).toEqual(["a"]);
});

test("搜索时不分大小写，名字和来源也能搜", () => {
  expect(searchable("地址", "Safari", "Hello")).toBe("地址\nsafari\nhello");
});

test("时间写成人话", () => {
  const now = new Date(2026, 11, 24, 15, 0).getTime();
  const at = (...rest: [number, number, number, number]) => ago(new Date(2026, ...rest).getTime(), now);
  expect([at(11, 24, 14, 59.6 as never), at(11, 24, 14, 30), at(11, 24, 9, 5), at(11, 23, 23, 0), at(2, 1, 8, 0)]).toEqual([
    "1 分钟前", "30 分钟前", "今天 09:05", "昨天 23:00", "3 月 1 日 08:00",
  ]);
  expect(ago(now - 10_000, now)).toBe("刚刚");
  expect(ago(new Date(2025, 0, 2).getTime(), now)).toBe("2025 年 1 月 2 日");
});

test("按天分组：今天、昨天，再往前写日期，跨年带年份", () => {
  const now = new Date(2026, 0, 2, 0, 10).getTime();
  expect(dayOf(now - 60_000, now)).toBe("今天");
  expect(dayOf(now - 20 * 60_000, now)).toBe("昨天");
  expect(dayOf(new Date(2025, 11, 30, 12).getTime(), now)).toBe("2025 年 12 月 30 日");
});

test("来源、分组、日期一起筛；数总数用同样的条件", () => {
  const now = new Date(2026, 11, 29, 15, 0).getTime();
  const { sql, count, params } = finding("a", "link", true, { source: "s", group: "g", when: "week", limit: 1000 }, now);
  expect(params).toEqual(["a", "link", "s", "g", new Date(2026, 11, 23).getTime()]);
  expect(sql).toContain("kind = ?2 AND source = ?3 AND group_id = ?4 AND at >= ?5");
  expect(sql.endsWith("LIMIT 1000")).toBe(true);
  expect(count.split("FROM")[1]).toBe(sql.split("FROM")[1]!.split(" ORDER")[0]!);
  expect(finding("", "all", true, { when: "older" }, now)).toMatchObject({ params: [new Date(2026, 10, 30).getTime()], count: "SELECT count(*) AS n FROM items WHERE at < ?1" });
});

test("置顶换位置：拖到哪张就排到那里；挪到头就不动", () => {
  const ids = ["a", "b", "c", "d"];
  expect([placed(ids, "d", "b"), placed(ids, "a", "c"), placed(ids, "b", -1), placed(ids, "a", -1), placed(ids, "x", 1)].map((one) => one.join(""))).toEqual(["adbc", "bcad", "bacd", "abcd", "abcd"]);
});
