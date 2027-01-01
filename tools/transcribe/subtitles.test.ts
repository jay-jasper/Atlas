import { expect, test } from "nsh/test";
import { parse, plain, shifted, write } from "./subtitles";

const time = (n: number) => `00:00:0${n},000 --> 00:00:0${n},900`;
/** 少见的写法一条都不能丢字；四种换行都一样，写回去再读一遍也一样。 */
function same(raw: string, want: string[], bad: number[] = []) {
  for (const end of ["\n", "\r\n", "\r", "\r\r\n"]) {
    const doc = parse(raw.replace(/\n/g, end));
    expect([doc.lines.map((line) => `${Math.floor(line.from)} ${line.text.replace(/\n/g, "/")}`), doc.bad]).toEqual([want, bad]);
    expect(parse(write(doc, "srt")).lines.map((line) => line.text)).toEqual(doc.lines.map((line) => line.text));
  }
}
test("字里有空行、单独一行数字、箭头，都不丢", () => {
  same(`1\n${time(1)}\n上\n\n下\n\n\n再下\n\n2\n${time(2)}\n乙\n`, ["1 上/下/再下", "2 乙"]);
  same(`1\n${time(1)}\n\n甲\n\n2\n${time(2)}\n乙`, ["1 甲", "2 乙"]);
  same(`1\n${time(1)}\n一共是\n\n42\n\n很多\n\n2\n${time(2)}\n乙`, ["1 一共是/42/很多", "2 乙"]);
  same(`1\n${time(1)}\nA --> B\n\n2\n${time(2)}\n乙`, ["1 A --> B", "2 乙"]);
});
test("编号没有、缺了、隔着空行，和中间少了空行", () => {
  same(`${time(1)}\n甲\n\n还有\n\n${time(2)}\n2012\n\n${time(3)}\n丙`, ["1 甲/还有", "2 2012", "3 丙"]);
  same(`1\n${time(1)}\n甲\n\n${time(2)}\n乙\n\n3\n${time(3)}\n丙`, ["1 甲", "2 乙", "3 丙"]);
  same(`1\n\n${time(1)}\n甲\n\n2\n\n${time(2)}\n乙`, ["1 甲", "2 乙"]);
  same(`1\n${time(1)}\n甲\n2\n${time(2)}\n乙`, ["1 甲", "2 乙"]);
});
test("坏的一条跳过，说得出是第几条；BOM 在开头和中间都行；一条都没有就报错", () => {
  same(`1\n${time(1)}\n甲\n\n2\n坏的时间\n字\n\n3\n${time(3)}\n丙`, ["1 甲", "3 丙"], [2]);
  same(`\uFEFF1\n${time(1)}\n甲\n\n\uFEFF1\n${time(2)}\n乙`, ["1 甲", "2 乙"]);
  expect(() => parse("只是一段文字")).toThrow("文件中没有字幕");
});
test("VTT 的代号和注释", () => {
  const doc = parse("\uFEFFWEBVTT\n\n00:01.000 --> 00:02.000\n<b>A&amp;B</b>\n\nNOTE 说明\n\n00:03.000 --> 00:04.000\n乙\n");
  expect([doc.format, doc.lines.map((line) => plain(line.text, "vtt"))]).toEqual(["vtt", ["A&B", "乙"]]);
});
const ASS = "[Script Info]\nTitle: x\n\n[V4+ Styles]\nStyle: Default\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\b1}Hi, there\\Nyou\nDialogue: 0,0:00:bad,0:00:02.00,Default,,0,0,0,,x\n";
test("ASS：逗号后面的字不切，样式原样留着，加译文；换成 SRT 只剩字", () => {
  const doc = parse(ASS);
  expect([doc.lines.length, doc.bad]).toEqual([1, [2]]);
  expect(write(shifted(doc, 1, 1), "ass", ["嗨"])).toBe("[Script Info]\nTitle: x\n\n[V4+ Styles]\nStyle: Default\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,{\\b1}Hi, there\\Nyou\\N嗨\n");
  expect(write(doc, "srt")).toBe("1\n00:00:01,000 --> 00:00:02,000\nHi, there\nyou\n");
  expect(write(parse(`${ASS}\n[Fonts]\nx: y\n`), "ass").endsWith("you\n\n[Fonts]\nx: y\n")).toBe(true);
});
test("SRT 换成 ASS、VTT、纯文字；挪到开头之前的不要", () => {
  const doc = parse("1\n00:00:01,000 --> 00:00:02,500\n<i>你好</i>\n世界\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n");
  expect(write(doc, "ass").endsWith("Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,你好\\N世界\nDialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,B\n")).toBe(true);
  expect(write(doc, "vtt").startsWith("WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\n<i>你好</i>\n世界\n")).toBe(true);
  expect(write(doc, "txt", ["Hello", ""])).toBe("你好\n世界\nHello\nB\n");
  expect(shifted(doc, -3, 1).lines.map((line) => [line.from, line.to])).toEqual([[0, 1]]);
});
