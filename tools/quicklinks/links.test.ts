import { expect, test } from "nsh/test";
import { fill, holesOf, placeOf, tidyTarget, writeDate } from "./links";

test("找出要填的", () => {
  expect(holesOf("https://x.com/{从}/{到}?d={date:yyyyMMdd}&q={选中内容}&a={从}").map((h) => [h.kind, h.name])).toEqual([["ask", "从"], ["ask", "到"], ["date", "yyyyMMdd"], ["selection", ""]]);
  expect(holesOf("https://x.com")).toEqual([]);
});
test("填进去", () => {
  expect(fill("https://x.com/?q={词}", { "{词}": "a b&c 中" })).toBe("https://x.com/?q=a%20b%26c%20%E4%B8%AD");
  expect(fill("{选中内容}", { "{选中内容}": "https://a.com/?x=1" })).toBe("https://a.com/?x=1");
  expect(fill("~/项目/{名字}", { "{名字}": "a b" })).toBe("~/项目/a b");
});
test("应用另外打开", () => {
  expect(["/Applications/A.app/", "file:///a%20b/c", "https://a.com/x.app", "~/Desktop"].map(placeOf)).toEqual([
    { place: "/Applications/A.app", app: true }, { place: "/a b/c", app: false }, { place: "https://a.com/x.app", app: false }, { place: "~/Desktop", app: false },
  ]);
});
test("补全网址", () => {
  expect(["github.com/a", "https://a.com", "~/Desktop", "/Applications/A.app", "mailto:a@b.c"].map(tidyTarget)).toEqual(["https://github.com/a", "https://a.com", "~/Desktop", "/Applications/A.app", "mailto:a@b.c"]);
  expect(writeDate(new Date(2026, 0, 5, 9, 3), "yyyy/MM/dd HH:mm")).toBe("2026/01/05 09:03");
});
