import { expect, test } from "nsh/test";
import { rename, type Rule, split } from "./names";

const base: Rule = { find: "", regex: false, to: "", letters: "same", start: 1, whole: false };
const items = ["/a/IMG 1.jpg", "/a/IMG 2.JPG", "/b/x.tar.gz"].map((path) => ({ path, date: "2026-12-25" }));
const names = (rule: Partial<Rule>) => rename(items, { ...base, ...rule }).map((r) => r.name);

test("查找替换、正则、编号、日期、大小写", () => {
  expect(names({ find: "IMG ", to: "照片$1-" })).toEqual(["照片$1-1.jpg", "照片$1-2.JPG", "x.tar.gz"]);
  expect(names({ find: "(\\w+) (\\d)", regex: true, to: "$2_$1" })).toEqual(["1_IMG.jpg", "2_IMG.JPG", "x.tar.gz"]);
  expect(names({ to: "{日期} {n} {name}", start: 9 })).toEqual(["2026-12-25 09 IMG 1.jpg", "2026-12-25 10 IMG 2.JPG", "2026-12-25 11 x.tar.gz"]);
  expect(names({ letters: "lower", whole: true })).toEqual(["img 1.jpg", "img 2.jpg", "x.tar.gz"]);
});
test("重名、空名、不能用的字符标出来", () => {
  expect(rename(items, { ...base, to: "same" }).map((r) => r.problem)).toEqual(["taken", "taken", undefined]);
  expect(rename([items[0]!, { path: "/a/img 9.jpg", date: "" }], { ...base, to: "Same" }).map((r) => r.problem)).toEqual(["taken", "taken"]);
  expect(rename(items, { ...base, find: "IMG 1", to: "a/b" })[0]!.problem).toBe("bad");
  expect(rename(items, { ...base, find: "IMG 1", to: "" })[0]!.problem).toBe("bad");
  expect(rename(items, base)[0]!.problem).toBe("same");
});
test("扩展名", () => {
  expect([split(".zshrc"), split("a.b c"), split("v1.2 说明.txt")]).toEqual([[".zshrc", ""], ["a.b c", ""], ["v1.2 说明", ".txt"]]);
});
