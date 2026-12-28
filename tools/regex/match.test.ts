import { expect, test } from "nsh/test";
import { find, parse, pieces, replace, risky } from "./match";

test("全部匹配和分组", () => {
  const { matches } = find("(?<year>\\d{4})-(\\d\\d)(x)?", "g", "2026-12 和 2027-01x");
  expect(matches.map((m) => m.text)).toEqual(["2026-12", "2027-01x"]);
  expect(matches[0]!.groups).toEqual([{ name: "1 year", text: "2026" }, { name: "2", text: "12" }, { name: "3", text: null }]);
  expect(find("\\d", "", "123").matches.length).toBe(1);
  expect(find("", "g", "abc").matches).toEqual([]);
  expect(find("(", "g", "abc").error).toBeTruthy();
  expect(parse("/a\\/b/gi", "g")).toEqual({ source: "a\\/b", flags: "gi" });
});

test("空的匹配不会停不下来", () => {
  expect(find("x*", "g", "a😀b").matches.length).toBe(4);
  expect(find("^", "gm", "a\nb").matches.length).toBe(2);
});

test("会越来越慢的写法认得出来", () => {
  for (const bad of ["(a+)+$", "(a|aa)+", "(\\w+\\s?)*$", "((ab)*c)*"]) expect(risky(bad)).toBe(true);
  for (const good of ["a+b*", "(ab)+", "(\\d+)-(\\d+)", "[a+]+", "\\(+\\)+", "(?:https?):\\/\\/\\S+"]) expect(risky(good)).toBe(false);
  expect(find("(a+)+$", "g", `${"a".repeat(60)}b`)).toEqual({ matches: [], slow: true });
});

test("替换和高亮", () => {
  expect(replace("(\\w+)@(\\w+)", "g", "a@b c@d", "$2:$1\\n")).toBe("b:a\n d:c\n");
  expect(pieces("a1b2", find("\\d", "g", "a1b2").matches)).toEqual([{ text: "a", match: null }, { text: "1", match: 0 }, { text: "b", match: null }, { text: "2", match: 1 }]);
});
