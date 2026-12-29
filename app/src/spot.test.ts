import { expect, test } from "nsh/test";
import { readOnly } from "./only";
import { checked, movedTo } from "./prefs";
import { colorOf, isEngine, isPath, linkOf, searchUrl } from "./spot";
import { askTime } from "./when";

test("网址：没写 https 的补上，文件名和一句话不算", () => {
  expect(["https://a.b/c", "github.com", "docs.rs.dev/x?y=1", "localhost:3000", "192.168.1.1/admin", "www.example.co.uk"].map(linkOf)).toEqual(["https://a.b/c", "https://github.com", "https://docs.rs.dev/x?y=1", "http://localhost:3000", "http://192.168.1.1/admin", "https://www.example.co.uk"]);
  expect(["readme.md", "main.rs", "1.5", "hello", "a b.com", "-a.com", "192.168.1.1", "file:///etc/passwd", "javascript:alert(1)", ""].map(linkOf)).toEqual(Array(10).fill(null));
});

test("颜色：带 # 或写成函数的才算", () => {
  expect(colorOf("#FF8800")?.hex).toBe("#ff8800");
  expect(colorOf("rgb(255 136 0)")?.all.some((one) => one.text === "#ff8800")).toBe(true);
  expect(["red", "123456", "#12", "sum(1,2,3)"].map(colorOf)).toEqual([null, null, null, null]);
});

test("位置和搜索网址", () => {
  expect(["/", "~", "~/D", "/usr/lo", "//x", "a/b", "~x"].map(isPath)).toEqual([true, true, true, true, false, false, false]);
  expect(searchUrl("https://a.b/?q={query}", "a&b $& 中")).toBe("https://a.b/?q=a%26b%20%24%26%20%E4%B8%AD");
  expect(["https://a.b/{query}", "https://a.b/", "file:///{query}"].map(isEngine)).toEqual([true, false, false]);
});

test("找文件的条件", () => {
  const now = new Date(2026, 11, 29, 15); // 周二
  const day = (d: number, m = 11) => new Date(2026, m, d).getTime() / 1000;
  expect(readOnly("*.pdf 上周 >10MB", now)).toEqual({ name: "", only: { folders: false, ends: ["pdf"], over: 10e6, since: day(21), until: day(28) }, any: true });
  expect(readOnly("报告 昨天 .docx", now)).toEqual({ name: "报告", only: { folders: false, ends: ["docx"], since: day(28), until: day(29) }, any: true });
  expect(readOnly("*.{png, jpg} 小于 500k", now).only).toEqual({ folders: false, ends: ["png", "jpg"], under: 500e3 });
  expect(readOnly("report last week", now).only).toEqual({ folders: false, ends: [], since: day(21), until: day(28) });
  expect(readOnly("合同 最近7天", now).only).toEqual({ folders: false, ends: [], since: day(23) });
  for (const plain of ["上周", "周报 v1.5", "3 > 2", "今天的会议"]) expect(readOnly(plain, now).any).toBe(false);
});

test("问时间", () => {
  const now = Date.UTC(2026, 11, 29, 3, 0); // 北京 11:00
  const ask = (text: string) => {
    const found = askTime(text, now, "Asia/Shanghai");
    return found && `${found.place?.zh ?? "这里"} ${found.time} ${found.day}`;
  };
  for (const [text, want] of [
    ["东京几点", "东京 12:00 0"], ["纽约时间", "纽约 22:00 -1"], ["time in London", "伦敦 03:00 0"], ["3 点纽约是几点", "纽约 14:00 -1"], ["15:30 伦敦几点", "伦敦 07:30 0"],
    ["纽约 9 点是几点", "这里 22:00 0"], ["9pm new york", "这里 10:00 0"], ["3pm to tokyo", "东京 16:00 0"], ["东京 3 点纽约几点", "纽约 13:00 -1"],
  ]) expect(`${text} ${ask(text!)}`).toBe(`${text} ${want}`);
  for (const text of ["东京", "3点", "纽约客", "巴黎世家", "几点"]) expect(ask(text)).toBe(null);
});

test("设置：坏的、不认识的丢掉；挪位置", () => {
  expect(checked({ rows: 99, screen: "primary", nope: 1, city: 3, hushFrom: "25:00", sounds: true, toString: 1 })).toEqual({ screen: "primary", sounds: true });
  expect(checked("x")).toEqual({});
  expect(movedTo(["a", "b", "c"], "a", 1)).toEqual(["b", "a", "c"]);
});
