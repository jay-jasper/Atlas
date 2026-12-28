import { expect, test } from "nsh/test";
import { filter, unique } from "./pages";

test("同一个网址只留一条", () => {
  const pages = unique([["", "https://a.com/", "1", "Chrome"], ["甲", "https://a.com/", "5", "Safari"], ["乙", "https://www.b.com/x", "9", "Edge"]], true);
  expect(pages.map((p) => [p.title, p.at, p.site])).toEqual([["乙", 9, "b.com"], ["甲", 5, "a.com"]]);
});
test("几个词都要对上，名字优先", () => {
  const all = unique([["网址大全", "https://x.com/github", "", "a"], ["GitHub", "https://github.com", "开发", "a"], ["文档 GitHub", "https://docs.x.com", "", "a"]], false);
  expect(filter(all, "github").map((p) => p.title)).toEqual(["GitHub", "文档 GitHub", "网址大全"]);
  expect(filter(all, "github 开发").map((p) => p.title)).toEqual(["GitHub"]);
  expect(filter(all, "没有")).toEqual([]);
});
