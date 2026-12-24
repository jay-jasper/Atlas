import { expect, test } from "nsh/test";
import { dropEmptyLines, joinLines, tidyJson, toMarkdown } from "./convert";

test("富文本变成 Markdown", () => {
  expect(toMarkdown('<meta charset="utf-8"><style>p{}</style><h2>标题</h2><p>一段 <b>加粗 </b>和 <a href="https://a.com/x(1)">链接</a></p>')).toBe("## 标题\n\n一段 **加粗** 和 [链接](https://a.com/x%281%29)");
  expect(toMarkdown("<ul><li>甲</li><li>乙<ol><li>丙</li><li>丁</li></ol></li></ul><p>完</p>")).toBe("- 甲\n- 乙\n  1. 丙\n  2. 丁\n\n完");
  expect(toMarkdown("<pre><code>a &lt; b\n  c</code></pre>")).toBe("```\na < b\n  c\n```");
  expect(toMarkdown("<table><tr><th>名</th><th>数</th></tr><tr><td>甲</td><td>1</td></tr></table>")).toBe("| 名 | 数 |\n| --- | --- |\n| 甲 | 1 |");
  expect(toMarkdown("1 &lt; 2 &#x4f60; &unknown;<br>第二行")).toBe("1 < 2 你 &unknown;\n第二行");
  expect(toMarkdown("<b></b>空的")).toBe("空的");
});

test("整理 JSON，长数字不变样", () => {
  expect(tidyJson('{"a":[1,2,{}],"b":12345678901234567890,"c":"x, {y}"}')).toBe('{\n  "a": [\n    1,\n    2,\n    {}\n  ],\n  "b": 12345678901234567890,\n  "c": "x, {y}"\n}');
  expect(tidyJson("[]")).toBe("[]");
  expect(tidyJson("{a:1}")).toBe(null);
  expect(tidyJson("12")).toBe(null);
});

test("合并成一行时中文之间不加空格", () => {
  expect(joinLines("第一行\n 第二行\n\nhello\nworld")).toBe("第一行第二行 hello world");
  expect(dropEmptyLines("a\n\n  \nb")).toBe("a\nb");
});
