import { expect, test } from "nsh/test";
import { ankiOf, csvOf } from "./keepsake";

const one = (text: string, made: string, target = "en") => ({ text, made, source: "zh-Hans", target });
/** 照 CSV 的规矩读回来：括起来的格里，两个引号是一个。 */
function parse(text: string, by: string): string[][] {
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const row = rows.at(-1)!;
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c;
      else if (text[i + 1] === '"') row[row.length - 1] += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === by) row.push("");
    else if (c === "\n") rows.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  return rows.slice(0, -1);
}
const HARD = [one("第一行\r\n第二行", "one\ntwo"), one("有\t制表符", "a\tb"), one("他说“好”", 'He said "ok", then left'), one("#井号开头", "#tag"), one("<b>粗</b>", "bold & plain"), one("平常", "plain")];

test("给 Anki 的：换行、制表符、引号、井号都原样读得回来", () => {
  const text = ankiOf(HARD);
  expect(text.startsWith("#separator:tab\n#html:false\n")).toBe(true);
  expect(text).toContain('"#井号开头"\t"#tag"\n');
  expect(text).toContain('"他说“好”"'.slice(1, -1) + '\t"He said ""ok"", then left"\n');
  expect(text.endsWith("平常\tplain\n")).toBe(true);
  expect(parse(text, "\t").slice(2)).toEqual(HARD.map((row) => [row.text.replace("\r\n", "\n"), row.made]));
});
test("给 Anki 的：同一句翻成几种语言，并成一张卡片", () => {
  expect(ankiOf([one("你好", "Hello"), one("谢谢", "Thanks"), one("你好", "こんにちは", "ja"), one("你好", "Hello")])).toBe('#separator:tab\n#html:false\n你好\t"Hello\n\nこんにちは"\n谢谢\tThanks\n');
  expect(ankiOf([])).toBe("#separator:tab\n#html:false\n");
});
test("CSV：Excel 认得出中文，一条一行，逗号和换行不串格", () => {
  const text = csvOf(HARD, ["原文", "译文", "原文语言", "译文语言"]);
  expect(text.startsWith("\ufeff原文,译文,原文语言,译文语言\r\n")).toBe(true);
  expect(parse(text.slice(1), ",").slice(1)).toEqual(HARD.map((row) => [row.text.replace("\r\n", "\n"), row.made, "zh-Hans", "en"]));
});
