import { expect, open, test } from "nsh/test";
import { moved, stamp } from "./cues";
import { written } from "./script";

type Row = [from: number, to: number, text: string];
/** 听完交回来的，一句一条。 */
const heard = (...words: string[]) => ({ language: "zh-CN", name: "中文", lines: words.map((word, n): Row[] => [[n * 3, n * 3 + 2, word]]) });
const SRT = "1\n00:00:01,000 --> 00:00:02,500\n第一句\n\n2\n00:01:00,000 --> 00:01:02,000\n最后一句\n";

/** 假的 Atlas。听写等着测试用 `finish` 给，存文件的都记下来。 */
async function start(found: string[] = [], platform = "macos", more: Record<string, unknown> = {}) {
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
    ...more,
  };
  const app = await open("./App.tsx", { platform, locale: "zh-CN", width: 980, height: 680, host: { handlers } } as never);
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
  await app.waitFor("已保存：访谈.srt，识别的语言是中文");
  expect(ran("write")).toEqual([{ beside: "/录音/访谈.m4a", end: "srt", text: "1\n00:00:00,000 --> 00:00:02,000\n转好的字\n" }, { beside: "/录音/讲座.m4a", end: "srt", text: "1\n00:00:00,000 --> 00:00:02,000\n讲座的字\n" }]);
  await app.press("role:button[调整时间]");
  await app.waitFor("最后一句");
  await app.press("role:button[延后 0.5 秒]");
  await app.press("role:button[延后 0.1 秒]");
  await app.waitFor("0:01.60");
  await app.press("role:button[保存为新文件]");
  await app.waitFor("已保存：访谈 已编辑.srt");
  expect(ran("write").at(-1)).toEqual({ beside: "/录音/访谈.srt", end: "srt", text: "1\n00:00:01,600 --> 00:00:03,100\n第一句\n\n2\n00:01:00,600 --> 00:01:02,600\n最后一句\n" });
  // 换一个来调，从头开始，不带上一个的
  await app.press("role:option[讲座.m4a]");
  await app.press("role:button[调整时间]");
  await app.waitFor("role:option[讲座.srt]");
  expect([app.count("role:option[访谈.srt]"), app.shows("0:01.60")]).toEqual([0, false]);
});
test("听一遍，换格式、改错词都不再听；要存才存，存过的不重复存", async () => {
  const { app, ran, run, finish } = await start();
  await run("make", ["/录音/甲.m4a"]);
  await app.press("role:button[开始转写]");
  await finish("/录音/甲.m4a", heard("打开科瑟", "写代码"));
  await app.waitFor("打开科瑟写代码\n");
  expect(app.shows("role:button[保存]")).toBe(false);
  await app.press("role:radio[VTT]");
  await app.waitFor("此格式尚未保存，识别的语言是中文");
  await app.press("role:button[复制全部文字]");
  await app.waitUntil(() => ran("copied").length === 1);
  expect(ran("copied")[0]).toBe("WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.000\n打开科瑟\n\n2\n00:00:03.000 --> 00:00:05.000\n写代码\n");
  await app.press("role:button[保存]");
  await app.waitFor("已保存：甲.vtt，识别的语言是中文");
  await app.press("role:button[经常听错的词]");
  await app.type("label:识别成的词", "科瑟");
  await app.type("label:改为的词", "Cursor");
  await app.press("role:button[添加]");
  await app.waitFor("更改尚未保存，识别的语言是中文");
  await app.press("role:radio[文字]");
  await app.waitFor("打开Cursor写代码\n");
  await app.press("role:button[保存]");
  await app.waitUntil(() => ran("write").length === 3);
  expect([ran("write").map((one) => one.end), ran("listen").length]).toEqual([["txt", "vtt", "txt"], 1]);
  // 换语言、添术语要重听才管用，但不丢手上的
  await app.type("label:可能出现的人名和术语", "周予安");
  await app.waitFor("role:button[按新设置重新转写]");
  expect(app.shows("打开Cursor写代码\n")).toBe(true);
  await app.press("role:button[按新设置重新转写]");
  await app.waitUntil(() => ran("listen").length === 2);
  expect(ran("listen")[1]).toEqual({ path: "/录音/甲.m4a", words: ["周予安"] });
});
test("再加新的只听新的；没听到、没存成都说清楚，转好的字不丢", async () => {
  const found: string[] = [];
  const { app, ran, run, finish } = await start(found);
  await run("make", ["/只读/甲.m4a"]);
  await app.press("role:button[开始转写]");
  await finish("/只读/甲.m4a", heard("转好的字"));
  await app.waitFor("转写已完成，但未能保存：此位置为只读，无法写入");
  await app.waitFor("转好的字\n");
  found.push("/录音/乙.m4a");
  await run("make");
  await app.press("role:button[开始转写]");
  await finish("/录音/乙.m4a", new Error("failed:sound.silent"));
  expect(ran("listen").map((one) => one.path)).toEqual(["/只读/甲.m4a", "/录音/乙.m4a"]);
  await app.press("role:option[乙.m4a]");
  await app.waitFor("没有检测到语音");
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
  await app.waitFor("role:button[保存 2 个新文件]");
  await app.type("label:延后的秒数，提前请输入负数", "一秒");
  await app.press("role:button[保存 2 个新文件]");
  expect(app.count("请输入 1.5 或 -2 这样的秒数")).toBe(2);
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

/** Windows 上没下载过的样子。下载等着测试用 `down` 放行。 */
function models() {
  const has = new Set<string>();
  const fetching = new Map<string, (ok: boolean) => void>();
  const get = (name: string) => new Promise<null>((done, fail) => fetching.set(name, (ok) => { if (ok) { has.add(name); done(null); } else fail(new Error("failed:speech.download 连不上，看看网络")); }));
  const handlers = {
    "speech.ready": async () => ({ language: "zh-CN", name: "中文", pack: has.has("speech") ? "ready" : "download", mic: "yes" }),
    "speech.fetch": () => get("speech"),
    "language.translate": async ({ texts, to, download }: any) => {
      if (!has.has("words")) {
        if (!download) throw new Error("failed:translate.download");
        await get("words");
      }
      return texts.map((text: string) => `${text}(${to})`);
    },
  };
  return { handlers, fetching };
}
test("Windows 上没下载过：写清楚多大，点了下载才下，断了能重试，下完接着转写", async () => {
  const { handlers, fetching } = models();
  const { app, ran, run, finish } = await start([], "windows", handlers);
  await run("make", ["C:\\录音\\甲.m4a", "C:\\录音\\乙.aiff"]);
  // 苹果的格式不收
  await app.press("role:button[开始转写]");
  await app.waitFor("需要先下载语音识别模型（约 150 MB），之后可离线使用");
  expect([fetching.size, ran("listen").length]).toEqual([0, 0]);
  await app.press("role:button[下载]");
  await app.waitUntil(() => fetching.size === 1);
  fetching.get("speech")!(false);
  fetching.clear();
  await app.waitFor("role:button[重试]");
  await app.press("role:button[重试]");
  await app.waitUntil(() => fetching.size === 1);
  fetching.get("speech")!(true);
  await finish("C:\\录音\\甲.m4a", heard("转好的字"));
  await app.waitFor("转好的字\n");
  expect([ran("listen").length, app.shows("id:download")]).toEqual([1, false]);
});
test("Windows 上加译文：只列中文和英文，先下载再接着翻好、保存；取消了不留半截", async () => {
  const { handlers, fetching } = models();
  const { app, ran, run } = await start([], "windows", handlers);
  await run("subtitles", ["C:\\片\\甲.srt"]);
  await app.waitFor("第一句");
  expect(app.shows("在本机离线翻译，目前只支持中文和英文互译。首次使用需要下载翻译模型（约 80–120 MB）。")).toBe(true);
  const into = async () => {
    await app.press("role:button[翻译为，无]");
    await app.waitUntil(() => app.menu() !== null);
  };
  await into();
  expect(app.menu()!.map((one) => one.label)).toEqual(["无", "简体中文", "English"]);
  await app.chooseMenuItem("English");
  await app.press("role:button[保存为新文件]");
  await app.waitFor("需要先下载翻译模型（约 120 MB），之后可离线使用");
  // 先不要
  await app.press("role:button[取消]");
  await app.waitFor("已取消");
  expect([fetching.size, ran("write").length, app.shows("id:download")]).toEqual([0, 0, false]);
  await app.press("role:button[保存为新文件]");
  await app.press("role:button[下载]");
  await app.waitUntil(() => fetching.size === 1);
  fetching.get("words")!(true);
  await app.waitUntil(() => ran("write").length === 1);
  expect(ran("write")[0].text.includes("第一句\n第一句(en)")).toBe(true);
});
