import { expect, test } from "nsh/test";
import { pathsOn } from "../shared/paths";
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
test("Windows 的路径和不能用的名字", () => {
  const windows = pathsOn(true);
  expect(windows.pathOf("file:///C:/a%20b/c.txt")).toBe("C:\\a b\\c.txt");
  expect(windows.pathOf("file://nas/share/c.txt")).toBe("\\\\nas\\share\\c.txt");
  expect([windows.nameOf("C:\\a b\\c.txt"), windows.folderOf("C:\\a b\\c.txt")]).toEqual(["c.txt", "C:\\a b"]);
  expect([pathsOn(false).nameOf("/a/b\\c.txt"), pathsOn(false).folderOf("/a/b\\c.txt"), pathsOn(false).pathOf("file:///a/b%20c")]).toEqual(["b\\c.txt", "/a", "/a/b c"]);
  const one = (to: string, on = windows) => rename([{ path: on.windows ? "C:\\a\\x.txt" : "/a/x.txt", date: "" }], { ...base, to, whole: true }, on)[0]!;
  expect(one("y.txt")).toEqual({ path: "C:\\a\\x.txt", name: "y.txt", problem: undefined });
  for (const name of ["a?.txt", "a|b", "con.txt", "LPT1", "a."]) expect(one(name).problem).toBe("bad");
  expect(one("a?.txt", pathsOn(false)).problem).toBe(undefined);
  expect(one("console.txt").problem).toBe(undefined);
});
test("扩展名", () => {
  expect([split(".zshrc"), split("a.b c"), split("v1.2 说明.txt")]).toEqual([[".zshrc", ""], ["a.b c", ""], ["v1.2 说明", ".txt"]]);
});
