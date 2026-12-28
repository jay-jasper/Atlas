import { expect, test } from "nsh/test";
import { cleanLinks, lacks, sayThen, sayWhen, TEMPLATES, THENS, WHENS } from "./rules";

test("只去掉追踪参数，别的一个字不动", () => {
  expect(cleanLinks("看 https://a.com/x?utm_source=q&id=3&fbclid=9#top 这个")).toBe("看 https://a.com/x?id=3#top 这个");
  expect(cleanLinks("https://b.com/?spm=1.2")).toBe("https://b.com/");
  expect(cleanLinks("https://www.bilibili.com/video/BV1?vd_source=ab&t=30")).toBe("https://www.bilibili.com/video/BV1?t=30");
  // 名字像但不是的留着，编码过的原样
  expect(cleanLinks("https://c.com/?reference=1&q=%E4%BD%A0&ref=x")).toBe("https://c.com/?reference=1&q=%E4%BD%A0&ref=x");
  expect(cleanLinks("没有网址 a?utm_source=1")).toBe("没有网址 a?utm_source=1");
});
test("14 个模板，都能直接用，也都说得清楚", () => {
  expect(TEMPLATES.length).toBe(14);
  expect(WHENS.length >= 12).toBe(true);
  for (const one of TEMPLATES) {
    const rule = { ...one, id: "a", on: true };
    expect(lacks(rule)).toBe("");
    expect(sayWhen(rule.when, (id) => id).includes("…")).toBe(false);
    for (const then of rule.then) expect(sayThen(then, (id) => id).includes("…")).toBe(false);
  }
});
test("对不上的、没填的说得出来", () => {
  const rule = (when: object, then: object[]) => ({ id: "a", name: "", on: true, when, then }) as never;
  expect(lacks(rule({ kind: "time", at: "25:00" }, [{ kind: "sort" }])) !== "").toBe(true);
  expect(lacks(rule({ kind: "time", at: "9:00" }, [{ kind: "sort" }])) !== "").toBe(true);
  expect(lacks(rule({ kind: "wake" }, [{ kind: "quit", app: "{app}" }])) !== "").toBe(true);
  expect(lacks(rule({ kind: "wake" }, [])) !== "").toBe(true);
  expect(lacks(rule({ kind: "wake" }, [{ kind: "wait" }]))).toBe("");
  expect(THENS.length).toBe(13);
});
