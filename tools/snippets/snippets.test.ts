import { expect, test } from "nsh/test";
import { argumentsOf, type Around, fill, format, nest, placeCursor, recase, strangers } from "./fill";
import { plist, readFile, rows } from "./imports";
import { protect, render } from "./markdown";
import { preview } from "./preview";
import { belongs, clash } from "./store";
import { mannerOf, typed } from "./typed";

const now = new Date(2026, 0, 31, 9, 5, 7);
const around = (more: Partial<Around> = {}): Around => ({ now, chinese: true, clipboard: "剪贴", uuid: () => "ID", snippet: () => undefined, values: {}, ...more });

test("日期可以设格式、加减；一月底加一个月是二月底", () => {
  expect(fill("{date} {time}", around())).toBe("2026年1月31日 09:05");
  expect(fill('{date format="yyyy-MM-dd" offset="+1M"} {date offset=-1d}', around())).toBe("2026-02-28 2026年1月30日");
  expect(fill("{datetime}", around({ chinese: false }))).toBe("Jan 31, 2026 at 9:05 AM");
  expect(format(now, "EEEE, MMM d 'at' h:mm a yy", false)).toBe("Saturday, Jan 31 at 9:05 AM 26");
});

test("剪贴板、编号、改大小写、光标", () => {
  expect(fill("{clipboard | uppercase}-{uuid | lowercase}", around({ clipboard: " ab " }))).toBe(" AB -id");
  expect(placeCursor(fill("a{cursor}b{cursor}c", around()))).toEqual({ text: "abc", cursor: 1 });
  expect(placeCursor("没有")).toEqual({ text: "没有" });
  // 剪贴板里写着变量，不再展开一次
  expect(fill("{clipboard}", around({ clipboard: "{uuid}" }))).toBe("{uuid}");
});

test("代码里的花括号不动，不认识的变量原样留下并列出来", () => {
  const code = "if (x) {return} {foo} ${date_x} {clipboard offset=1} {selection}";
  expect(fill(code, around())).toBe(code);
  expect(strangers(code)).toEqual(["{clipboard offset=1}", "{selection}"]);
  expect(strangers('{date locale="fr-FR"} {date offset="+ 2d"}')).toHaveLength(2);
});

test("要填的表：同名的只填一次", () => {
  const body = '{argument name="称呼"}{argument}{argument name="称呼"}{argument name="口气" options="客气, 随意" default="客气"}{argument}';
  expect(argumentsOf(body).map((a) => [a.name, a.type, a.default])).toEqual([["称呼", "line", undefined], ["#1", "line", undefined], ["口气", "options", "客气"], ["#2", "line", undefined]]);
  expect(fill(body, around({ values: { 称呼: "李", "#1": "一", "#2": "二" } }))).toBe("李一李客气二");
});

test("放进另一个片段；套成圈时报错", () => {
  const all: Record<string, string> = { 签名: "李{cursor}", 圈: '{snippet name="圈"}' };
  expect(nest('你好{cursor} {snippet name="签名"} {snippet name="没有"}', (n) => all[n])).toBe('你好{cursor} 李 {snippet name="没有"}');
  expect(() => nest(all.圈!, (n) => all[n])).toThrow("loop:");
});

test("Markdown 变成 HTML，纯文字里没有记号；变量的值不当记号", () => {
  const { html, plain } = render(`# 标题\n**粗** *斜* [站](https://a.com?x=1&y=2)\n- 一\n- ${protect("a*b*<c>")}`);
  expect(plain).toBe("标题\n粗 斜 站\n• 一\n• a*b*<c>");
  expect(html).toContain('<h1>标题</h1><div><b>粗</b> <i>斜</i> <a href="https://a.com?x=1&amp;y=2">站</a></div><ul><li>一</li><li>a*b*&lt;c&gt;</li></ul>');
  expect(render("[x](javascript:alert)").html).not.toContain("<a");
});

const file = (name: string, text: string, inside: { name: string; text: string }[] = []) => readFile({ name, text, inside }).map((s) => [s.name, s.body, s.keyword, s.tags.join()]);

test("读 Raycast 的 JSON 和表格", () => {
  expect(file("a.json", '[{"name":"邮箱","text":"a@b.c","keyword":"@@"},{"name":"空","text":""}]')).toEqual([["邮箱", "a@b.c", "@@", ""]]);
  expect(file("a.csv", 'Name,Text,Keyword\n地址,"上海,\n""徐汇""",;dz\n')).toEqual([["地址", '上海,\n"徐汇"', ";dz", ""]]);
  expect(file("te.csv", '";sig","李","签名"\r\n')).toEqual([["签名", "李", ";sig", ""]]);
  expect(rows("a,,b\n\nc")).toEqual([["a", "", "b"], ["c"]]);
});

test("读文本替换、TextExpander、Alfred、Espanso", () => {
  const list = '<?xml version="1.0"?><!DOCTYPE plist><plist version="1.0"><array><dict><key>phrase</key><string>在路上 &amp; 马上到</string><key>shortcut</key><string>omw</string></dict><dict/></array></plist>';
  expect(file("t.plist", list)).toEqual([["omw", "在路上 & 马上到", "omw", ""]]);
  expect(plist("<plist><dict><key>a</key><true/><key>b</key><array/><key>c</key><integer>3</integer></dict></plist>")).toEqual({ a: true, b: [], c: 3 });
  const te = "<plist><dict><key>groupInfo</key><dict><key>groupName</key><string>工作</string></dict><key>snippetsTE2</key><array><dict><key>abbreviation</key><string>;d</string><key>label</key><string></string><key>plainText</key><string>%Y-%m-%d%|</string></dict></array></dict></plist>";
  expect(file("g.textexpander", te)).toEqual([["%Y-%m-%d%|", '{date format="yyyy-MM-dd"}{cursor}', ";d", "工作"]]);
  expect(file("客服.alfredsnippets", "", [
    { name: "info.plist", text: "<plist><dict><key>snippetkeywordprefix</key><string>!</string></dict></plist>" },
    { name: "x.json", text: '{"alfredsnippet":{"snippet":"{date:long}好","name":"好","keyword":"hi"}}' },
  ])).toEqual([["好", "{date}好", "!hi", "客服"]]);
  const yaml = 'matches:\n  - trigger: ":a"\n    replace: "一\\n二$|$"\n  - triggers: [":b", ":c"]\n    label: 块\n    replace: |\n      第一行\n        缩进\n\n      第三行\n  - trigger: \':d\'\n    replace: 甲 # 说明\n';
  expect(file("base.yml", yaml)).toEqual([["一", "一\n二{cursor}", ":a", ""], ["块", "第一行\n  缩进\n\n第三行", ":b", ""], ["甲", "甲", ":d", ""]]);
});

const bits = (body: string) => preview({ body, rich: false }, around({ clipboard: "复制的" }), "要填的").pieces.map((p) => `${p.kind}:${p.text}`);

test("预览标出变量填进去的部分和光标；要填的写上名字", () => {
  expect(bits('你好 {argument name="称呼"}{cursor}，{date}')).toEqual(["plain:你好 ", "value:称呼", "cursor:", "plain:，", "value:2026年1月31日"]);
  expect(bits('{argument}{argument name="口气" options="客气, 随意"}{clipboard | uppercase}')).toEqual(["value:要填的", "value:客气", "value:复制的"]);
  expect(preview({ body: "**{clipboard}**{cursor}", rich: true }, around({ clipboard: "a*b" }), "").html).toContain("<b>a*b</b></div>");
});

test("片段库左边一格里有哪些", () => {
  const s = { id: "1", name: "地址", body: "上海", rich: 0, keyword: "", tags: "工作, 地址", pinned: 0, updated: 1, used: 0, deleted: null, apps: "", cased: 0 };
  const shelves = ["all", "used", "pinned", "keyword", "deleted", "#工作", "#工"];
  expect(shelves.filter((one) => belongs(s, one))).toEqual(["all", "#工作"]);
  expect(shelves.filter((one) => belongs({ ...s, used: 5, pinned: 1, keyword: ";dz" }, one))).toEqual(["all", "used", "pinned", "keyword", "#工作"]);
  expect(shelves.filter((one) => belongs({ ...s, deleted: 9, keyword: ";dz" }, one))).toEqual(["deleted"]);
});

test("能选几样的：先后照选项；没写 options 就当普通一行", () => {
  expect(argumentsOf('{argument name="水果" options="苹果, 梨, 桃" type="many"}{argument name="一行" type="many"}').map((a) => [a.type, a.options.length])).toEqual([["many", 3], ["line", 0]]);
});

test("跟着打的大小写变：标记、网址和没认出来的变量不动", () => {
  expect([recase("on my way {foo}", "title"), recase("on my way {foo}", "upper"), recase("on my way", "as")]).toEqual(["On my way {foo}", "ON MY WAY {foo}", "on my way"]);
  expect([recase("“hi” there", "title"), recase("你好 abc", "upper")]).toEqual(["“Hi” there", "你好 ABC"]);
  const html = '<div><b>tom</b> &amp; <a href="https://a.com/x">jerry</a></div>';
  expect(recase(html, "upper", true)).toBe('<div><b>TOM</b> &amp; <a href="https://a.com/x">JERRY</a></div>');
  expect(recase(html, "title", true)).toBe('<div><b>Tom</b> &amp; <a href="https://a.com/x">jerry</a></div>');
  expect(placeCursor(recase(fill("straße{cursor}!", around()), "upper"))).toEqual({ text: "STRASSE!", cursor: 7 });
  expect([";omw", ";Omw", ";OMW", ";OmW"].map((one) => mannerOf(one, ";omw"))).toEqual(["as", "title", "upper", "title"]);
});

test("试打框和真的展开是同一套规则", () => {
  const all = (text: string, keyword: string, when: "now" | "keep" | "drop" = "now", inside = false) => {
    const hit = typed(text, keyword, when, inside);
    return hit && [hit.before, hit.tail];
  };
  expect(all("好 ;dz", ";dz")).toEqual(["好 ", ""]);
  expect(all("好；ＤＺ", ";dz")).toEqual(["好", ""]);
  // 字母开头的要等空格；贴着英文单词的不算，贴着汉字的算
  expect([all("omw", "omw"), all("omw ", "omw"), all("tomw ", "omw"), all("我omw ", "omw")]).toEqual([null, ["", " "], null, ["我", " "]]);
  expect([all(";dz", ";dz", "keep"), all(";dz,", ";dz", "keep"), all(";dz,", ";dz", "drop")]).toEqual([null, ["", ","], ["", ""]]);
  expect(all("tomw", "omw", "now", true)).toEqual(["t", ""]);
});

test("同一个缩写：应用有重叠才算重了", () => {
  expect([clash("", ""), clash("a", "a\nb"), clash("a", "b"), clash("a", "")]).toEqual([true, true, false, false]);
});
