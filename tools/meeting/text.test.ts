import { expect, test } from "nsh/test";
import { markdown, turns } from "./text";
const line = (id: string, who: "me" | "them", at: number, text: string) => ({ id, who, at: at * 1000, text });
test("同一个人接着说的并成一段，换人、隔久了另起", () => {
  const all = turns([line("2", "them", 5, "下周三发。"), line("1", "them", 1, "先说时间。"), line("3", "me", 8, "OK"), line("4", "me", 10, "sounds good"), line("5", "me", 90, "还有一件事")]);
  expect(all.map((t) => [t.id, t.who, t.text])).toEqual([["1", "them", "先说时间。下周三发。"], ["3", "me", "OK sounds good"], ["5", "me", "还有一件事"]]);
});
test("写成 Markdown，没有笔记就不留空标题", () => {
  const meeting = { id: "m", title: "周会", began: 0, ended: 65_000, notes: "" };
  const text = markdown(meeting, [line("1", "me", 61, "散会")]);
  expect(text.startsWith("# 周会\n")).toBe(true);
  expect(text.includes("1:01")).toBe(true);
  expect(text.match(/^## /gm)!.length).toBe(1);
  expect(markdown({ ...meeting, notes: "记得订票" }, []).match(/^## /gm)!.length).toBe(2);
});
