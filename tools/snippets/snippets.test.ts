import { expect, test } from "nsh/test";
import { argumentsOf, type Around, fill, format, nest, placeCursor, recase, strangers } from "./fill";
import { plist, readFile, rows } from "./imports";
import { protect, render } from "./markdown";
import { glance, preview } from "./preview";
import { appsHere, belongs, clash, type Snippet, triggersOf } from "./store";
import { adopt, blanks, edit, toBody, toShown } from "./tokens";
import { mannerOf, typed } from "./typed";
import { ago } from "./words";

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
  expect(argumentsOf('{argument name="水果" options="苹果, 梨, 桃" type="many"}{argument name="单行" type="many"}').map((a) => [a.type, a.options.length])).toEqual([["many", 3], ["line", 0]]);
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

const shown = (body: string) => { const names = new Map<string, string>(); return { names, text: toShown(body, names) }; };
test("输入框里写名字，存的是代码", () => {
  const body = '{argument name="称呼"}，{date offset="+1d"} 前回复{cursor}。{date}{date format="yyyy"} {selection} {return}';
  const { names, text } = shown(body);
  expect(text).toBe("⟦称呼⟧，⟦明天⟧ 前回复⟦光标⟧。⟦日期⟧⟦日期 2⟧ {selection} {return}");
  expect(toBody(text, names)).toBe(body);
  expect(shown('{time offset="+2h"}{date offset="-3M"}{snippet name="签名"}{argument}').text).toBe("⟦2 小时后的时间⟧⟦3 个月前的日期⟧⟦片段 签名⟧⟦填写字段⟧");
  // 内容里本来就有这种括号，不碰
  expect(shown("⟦日期⟧{date}").text).toBe("⟦日期⟧{date}");
  expect(edit("⟦日期⟧{date}", "⟦日期⟧{date}!", new Map()).body).toBe("⟦日期⟧{date}!");
});

test("改字时小块要么整个在，要么整个不在", () => {
  const body = '好 {argument name="称呼"} 见 {date}。';
  const { names, text } = shown(body);
  const now = (after: string) => edit(body, after, names);
  expect(text).toBe("好 ⟦称呼⟧ 见 ⟦日期⟧。");
  // 删掉右括号，整块都去掉
  expect(now("好 ⟦称呼⟧ 见 ⟦日期。")).toEqual({ body: '好 {argument name="称呼"} 见 。', shown: "好 ⟦称呼⟧ 见 。", caret: 9 });
  // 在要填的里面改名；在日期里面打字不算
  expect(now("好 ⟦称x呼⟧ 见 ⟦日期⟧。")).toEqual({ body: '好 {argument name="称x呼"} 见 {date}。', shown: "好 ⟦称x呼⟧ 见 ⟦日期⟧。", caret: 5 });
  expect(now("好 ⟦称呼⟧ 见 ⟦日x期⟧。")).toEqual({ body, shown: text, caret: 13 });
  // 撤销和自己打的代码都认得
  expect(edit("好  见 。", "好 ⟦称呼⟧ 见 。", names).body).toBe('好 {argument name="称呼"} 见 。');
  expect(edit("a", "a{time}", names)).toEqual({ body: "a{time}", shown: "a⟦时间⟧", caret: 5 });
  expect(edit("a", "a⟦日期⟧⟦姓名⟧", new Map()).body).toBe('a{date}{argument name="姓名"}');
  // 在一块前面再放一块、只删前面那块，都不碰后面的
  expect(edit("{date}", "⟦剪贴板⟧⟦日期⟧", new Map([["剪贴板", "{clipboard}"], ["日期", "{date}"]])).body).toBe("{clipboard}{date}");
  expect(edit("{clipboard}{date}", "⟦日期⟧", new Map()).body).toBe("{date}");
  // 名字删空了再打，还是那一处
  const empty = edit('{argument name="名" options="甲, 乙"}', "⟦⟧", new Map([["名", '{argument name="名" options="甲, 乙"}']]));
  expect(empty.body).toBe('{argument name="" options="甲, 乙"}');
});

test("认出别的软件的写法：链接、勾选框和代码里的方括号不算", () => {
  expect(blanks("[名称]，{{ name }} 好 [看板](https://a.com) - [x] a[index] [1] ![图片] {date}")).toEqual(["[名称]", "{{ name }}"]);
  expect(adopt("[名称]，{{ name }}{date}[x](a)")).toBe('{argument name="名称"}，{argument name="name"}{date}[x](a)');
});

test("列表里的一行：换行变空格，带格式的去掉记号，变量是一小块", () => {
  const row = (body: string, rich = false) => glance(body, (text) => preview({ body: text, rich }, around(), "").pieces).map((p) => `${p.kind}:${p.text}`);
  expect(row('\n{argument name="称呼"}，您好：\n\n{cursor}收到')).toEqual(["value:称呼", "plain:，您好： ", "plain:收到"]);
  expect(row("# 本周\n- **做完了**：{date}", true)).toEqual(["plain:本周 • 做完了：", "value:2026年1月31日"]);
});

test("上次用是什么时候", () => {
  const at = (day: number, hour: number) => new Date(2026, 4, day, hour).getTime();
  expect([at(20, 9), at(20, 1), at(19, 23), at(18, 1), at(1, 8)].map((then) => ago(then, at(20, 9)))).toEqual(["刚刚", "今天", "昨天", "2 天前", "19 天前"]);
});

test("限定的应用是同步来的、这个系统上没有的：这里都展开；同一个缩写有好几条的不放开", () => {
  const one = (id: string, keyword: string, apps: string) => ({ id, keyword, apps }) as Snippet;
  expect([appsHere({ apps: "com.apple.mail\noutlook.exe" }, false), appsHere({ apps: "com.apple.mail\noutlook.exe\nMS.Teams_8w!App" }, true)]).toEqual([["com.apple.mail"], ["outlook.exe", "MS.Teams_8w!App"]]);
  const list = [one("1", ";a", "com.apple.mail"), one("2", ";b", "com.apple.mail"), one("3", ";b", "com.slack"), one("4", ";c", ""), one("5", ";d", "com.apple.mail\noutlook.exe")];
  expect(triggersOf(list, true)).toEqual([
    { id: "1", text: ";a" }, { id: "2", text: ";b", apps: ["com.apple.mail"] }, { id: "3", text: ";b", apps: ["com.slack"] }, { id: "4", text: ";c" }, { id: "5", text: ";d", apps: ["com.apple.mail", "outlook.exe"] },
  ]);
  expect(triggersOf(list, false)[0]).toEqual({ id: "1", text: ";a", apps: ["com.apple.mail"] });
});
