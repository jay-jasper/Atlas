import { expect, open, test } from "nsh/test";
import { moved, stamp } from "./cues";
import { written } from "./script";

type Row = [from: number, to: number, text: string];
/** 听完交回来的，一句一条。 */
const heard = (...words: string[]) => ({ language: "zh-CN", name: "中文", lines: words.map((word, n): Row[] => [[n * 3, n * 3 + 2, word]]) });
const SRT = "1\n00:00:01,000 --> 00:00:02,500\n第一句\n\n2\n00:01:00,000 --> 00:01:02,000\n最后一句\n";

/** 假的 Atlas。听写等着测试用 `finish` 给，存文件的都记下来。 */
async function start(found: string[] = []) {
  const said: [string, any][] = [];
  const ran = (what: string) => said.filter(([one]) => one === what).map(([, data]) => data);
  const waiting = new Map<string, { done: (what: unknown) => void; fail: (error: Error) => void; job: string }>();
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.toast": null, "settings.all": {}, "commands.hotkeyList": [], "selection.current": async () => ({ files: found }),
    "db.run": async (steps: any) => steps.map(() => []),
    "clipboard.write": async (data: any) => (said.push(["copied", data.text]), true),
    "speech.languages": [{ id: "zh-CN", name: "中文" }],
    "speech.listen": ({ job, path, ...data }: any) => {
      said.push(["listen", { path, ...data }]);
      return new Promise((done, fail) => waiting.set(path, { done, fail, job }));
    },
    "job.stop": async ({ id }: any) => [...waiting.values()].find((one) => one.job === id)?.fail(new Error("failed:stopped")),
    "language.detect": "zh-Hans", "language.translate": async ({ texts, to }: any) => texts.map((text: string) => `${text}(${to})`),
    "files.read": { text: SRT },
    "files.beside": async ({ beside, end, add, text }: any) => {
      if (beside.includes("只读")) throw new Error("failed:readOnly");
      said.push(["write", { beside, end, text }]);
      return beside.replace(/\.\w+$/, `${add ?? ""}.${end}`);
    },
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 980, height: 680, host: { handlers } } as never);
  const run = (command: string, files?: string[]) => app.host.send("run", { command, input: files ? { files } : null } as never);
  /** 这个录音听完了；`Error` 是没听成。 */
  const finish = async (path: string, what: unknown) => {
    await app.waitUntil(() => waiting.has(path));
    const { done, fail } = waiting.get(path)!;
    waiting.delete(path);
    what instanceof Error ? fail(what) : done(what);
  };
  return { app, ran, run, finish };
}

test("时间怎么挪：先按帧率乘，再推后；挪到开头之前的不要", () => {
  expect(moved([10, 12, ""], 1.5, 25 / 24)).toEqual([10 * (25 / 24) + 1.5, 12 * (25 / 24) + 1.5]);
  expect(moved([1, 3, ""], -2, 1)).toEqual([0, 1]);
  expect(moved([1, 2, ""], -2, 1)).toBe(null);
  expect([stamp(1.5), stamp(59.999), stamp(3723.4)]).toEqual(["0:01.50", "1:00.00", "1:02:03.40"]);
});
test("转成字幕以后直接接着调，不用另外打开；存的时候带着改的", async () => {
  const { app, ran, run, finish } = await start();
  await run("make", ["/录音/访谈.m4a", "/录音/讲座.m4a"]);
  await app.waitFor("role:button[转写 2 个]");
  await app.press("role:radio[SRT]");
  await app.press("role:button[转写 2 个]");
  await finish("/录音/访谈.m4a", heard("转好的字"));
  await finish("/录音/讲座.m4a", heard("讲座的字"));
  expect(ran("listen")).toEqual([{ path: "/录音/访谈.m4a", words: [] }, { path: "/录音/讲座.m4a", words: [] }]);
  await app.waitFor("存好了：访谈.srt，听到的是中文");
  expect(ran("write")).toEqual([{ beside: "/录音/访谈.m4a", end: "srt", text: "1\n00:00:00,000 --> 00:00:02,000\n转好的字\n" }, { beside: "/录音/讲座.m4a", end: "srt", text: "1\n00:00:00,000 --> 00:00:02,000\n讲座的字\n" }]);
  await app.press("role:button[接着调字幕]");
  await app.waitFor("最后一句");
  await app.press("role:button[推后 0.5 秒]");
  await app.press("role:button[推后 0.1 秒]");
  await app.waitFor("0:01.60");
  await app.press("role:button[存成新文件]");
  await app.waitFor("存好了：访谈 改过.srt");
  expect(ran("write").at(-1)).toEqual({ beside: "/录音/访谈.srt", end: "srt", text: "1\n00:00:01,600 --> 00:00:03,100\n第一句\n\n2\n00:01:00,600 --> 00:01:02,600\n最后一句\n" });
  // 换一个来调，从头开始，不带上一个的
  await app.press("role:option[讲座.m4a]");
  await app.press("role:button[接着调字幕]");
  await app.waitFor("role:option[讲座.srt]");
  expect([app.count("role:option[访谈.srt]"), app.shows("0:01.60")]).toEqual([0, false]);
});
test("听一遍，换格式、改错词都不再听；要存才存，存过的不重复存", async () => {
  const { app, ran, run, finish } = await start();
  await run("make", ["/录音/甲.m4a"]);
  await app.press("role:button[转成文字]");
  await finish("/录音/甲.m4a", heard("打开科瑟", "写代码"));
  await app.waitFor("打开科瑟写代码\n");
  expect(app.shows("role:button[存下来]")).toBe(false);
  await app.press("role:radio[VTT]");
  await app.waitFor("这种格式还没存，听到的是中文");
  await app.press("role:button[复制全文]");
  await app.waitUntil(() => ran("copied").length === 1);
  expect(ran("copied")[0]).toBe("WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.000\n打开科瑟\n\n2\n00:00:03.000 --> 00:00:05.000\n写代码\n");
  await app.press("role:button[存下来]");
  await app.waitFor("存好了：甲.vtt，听到的是中文");
  await app.press("role:button[总听错的词]");
  await app.type("label:听成了什么", "科瑟");
  await app.type("label:改成什么", "Cursor");
  await app.press("role:button[加上]");
  await app.waitFor("改过以后还没存，听到的是中文");
  await app.press("role:radio[文字]");
  await app.waitFor("打开Cursor写代码\n");
  await app.press("role:button[存下来]");
  await app.waitUntil(() => ran("write").length === 3);
  expect([ran("write").map((one) => one.end), ran("listen").length]).toEqual([["txt", "vtt", "txt"], 1]);
  // 换语言、添术语要重听才管用，但不丢手上的
  await app.type("label:会出现的人名、术语", "周予安");
  await app.waitFor("role:button[按新设置重听]");
  expect(app.shows("打开Cursor写代码\n")).toBe(true);
  await app.press("role:button[按新设置重听]");
  await app.waitUntil(() => ran("listen").length === 2);
  expect(ran("listen")[1]).toEqual({ path: "/录音/甲.m4a", words: ["周予安"] });
});
test("再加新的只听新的；没听到、没存成都说清楚，转好的字不丢", async () => {
  const found: string[] = [];
  const { app, ran, run, finish } = await start(found);
  await run("make", ["/只读/甲.m4a"]);
  await app.press("role:button[转成文字]");
  await finish("/只读/甲.m4a", heard("转好的字"));
  await app.waitFor("转好了，但没存成：这里只能读，不能写");
  await app.waitFor("转好的字\n");
  found.push("/录音/乙.m4a");
  await run("make");
  await app.press("role:button[转成文字]");
  await finish("/录音/乙.m4a", new Error("failed:sound.silent"));
  expect(ran("listen").map((one) => one.path)).toEqual(["/只读/甲.m4a", "/录音/乙.m4a"]);
  await app.press("role:option[乙.m4a]");
  await app.waitFor("没有听到说话");
});
test("每种格式怎么写：停得久另起一段，错词断在两条中间也改，时间不动", () => {
  const one = { lines: [[[0, 1, "我是周"], [1, 2.5, "雨安， "]], [[2.6, 3, "a < b & c"]], [[9, 3661.5, "完"]]] as [number, number, string][][] };
  const fixes = [{ from: "周雨安", to: "周予安" }];
  expect(written(one, "txt", "", fixes)).toBe("我是周予安，a < b & c\n\n完\n");
  expect(written(one, "md", "访谈", [])).toBe("# 访谈\n\n**00:00:00** 我是周雨安，\n\n**00:00:02** a < b & c\n\n**00:00:09** 完\n");
  expect(written(one, "srt", "", fixes)).toBe("1\n00:00:00,000 --> 00:00:01,000\n我是周予安\n\n2\n00:00:02,600 --> 00:00:03,000\na < b & c\n\n3\n00:00:09,000 --> 01:01:01,500\n完\n");
  expect(written(one, "vtt", "", []).includes("00:00:02.600 --> 00:00:03.000\na &lt; b &amp; c\n")).toBe(true);
});
test("字幕交给转写也认得，到字幕那一页；秒数写错了不做", async () => {
  const { app, ran, run } = await start(["/片/甲.srt", "/片/乙.ass"]);
  await run("make");
  await app.waitFor("role:button[存 2 个新文件]");
  await app.type("label:推后几秒，提前写负数", "一秒");
  await app.press("role:button[存 2 个新文件]");
  expect(app.count("秒数写成 1.5 或 -2 这样")).toBe(2);
  expect(ran("write").length).toBe(0);
});
test("取消马上停，还没做的不做，能重新开始", async () => {
  const { app, ran, run } = await start();
  await run("make", ["/录音/甲.m4a", "/录音/乙.m4a"]);
  await app.press("role:button[转写 2 个]");
  await app.waitUntil(() => ran("listen").length === 1);
  await app.press("role:button[取消]");
  await app.waitFor("已取消");
  expect([ran("listen").length, app.shows("role:button[转写 2 个]")]).toEqual([1, true]);
});
