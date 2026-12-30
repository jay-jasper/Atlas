import { expect, test } from "nsh/test";
import { tasks, toHtml } from "./rich";
import { boxes, onReturn, toggle } from "./writing";

/** `|` 是光标。在那里按回车，回答改完的样子；不管就是 `null`。 */
function enter(text: string): string | null {
  const at = text.indexOf("|");
  const before = text.replace("|", "");
  const now = `${before.slice(0, at)}\n${before.slice(at)}`;
  const edit = onReturn(before, now, at + 1);
  return edit && `${now.slice(0, edit.from)}${edit.text}|${now.slice(edit.to)}`;
}
test("回车接着列表", () => {
  const all: [string, string | null][] = [
    ["- 一|", "- 一\n- |"], ["  * 一|\n后", "  * 一\n  * |\n后"], ["9. 九|", "9. 九\n10. |"], ["1) a|", "1) a\n2) |"], ["- [x] 做完|", "- [x] 做完\n- [ ] |"],
    ["- 前|后", "- 前\n- |后"], ["- |后", "- \n- |后"], ["- 一|\n\n\n二", "- 一\n- |\n\n\n二"],
    ["- 一\n- |", "- 一\n|"], ["- [ ] |\n后", "|\n后"], ["3. |", "|"],
    ["普通一行|", null], ["-没有空格|", null], ["- 一\n|\n二", null], ["* * *|", null], ["```\n- 代码|\n```", null], ["```\nx\n```\n- 一|", "```\nx\n```\n- 一\n- |"], ["|- 一", null],
  ];
  for (const [text, wanted] of all) expect([text, enter(text)]).toEqual([text, wanted]);
});
test("不是只多一个换行就不管：粘贴、删除、输入法上屏", () => {
  expect([onReturn("- a", "- a\n\n", 5), onReturn("- a\n", "- a", 3), onReturn("- ni", "- 你", 3), onReturn("- a", "- ab", 4), onReturn("- a", "- b\n", 4)]).toEqual([null, null, null, null, null]);
});
test("点第几个方框就改哪一个，对不上就不改", () => {
  const text = "- [ ] 一\n  - [x] 二\n\n```\n- [ ] 代码\n```\n> 1. [ ] 三\n\n[ ] 不是\n- [ ] 四";
  expect([boxes(text).map((one) => one.on), tasks(text)]).toEqual([[false, true, false, false], [false, true, false, false]]);
  expect(toggle(text, tasks(text), 2, true)).toBe(text.replace("[ ] 三", "[x] 三"));
  expect(toggle(text, tasks(text), 1, false)).toBe(text.replace("[x]", "[ ]"));
  expect([toggle(text, [false], 0, true), toggle(text, tasks(text), 9, true)]).toEqual([null, null]);
});
test("复制带排版的：标题、列表、方框、表格、链接；尖括号是文字", () => {
  const html = toHtml("# 标题\n\n第一行 **粗** `a<b`\n第二行\n\n- 一\n- [x] 二\n\n3. 三\n\n| 甲 | 乙 |\n|---|---|\n| 1 | 2 |\n\n[网](https://a.com) [坏](javascript:alert) <b>x</b>\n\n```js\nif (a < b) {}\n```");
  for (const part of ["<h1>标题</h1>", "<strong>粗</strong>", "a&lt;b</code>", "<br>第二行", "<li>一</li>", "☑ 二", '<ol start="3"><li>三</li></ol>', ">甲</th>", ">2</td>", '<a href="https://a.com">网</a>', "&lt;b&gt;x&lt;/b&gt;", "if (a &lt; b) {}"]) expect([part, html.includes(part)]).toEqual([part, true]);
  expect([html.includes("javascript"), html.includes("<b>x")]).toEqual([false, false]);
});
