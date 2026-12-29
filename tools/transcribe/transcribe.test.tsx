import { expect, open, test } from "nsh/test";
import { moved, stamp } from "./cues";

async function start(found: string[] = []) {
  const said: [string, any][] = [];
  const ran = (what: string) => said.filter(([one]) => one === what).map(([, data]) => data);
  let id = 0;
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.toast": null, "settings.all": {}, "commands.hotkeyList": [], "selection.current": async () => ({ files: found }),
    "db.run": async (steps: any) => steps.map(() => []),
    "program.run": async ({ name, args }: any) => {
      said.push([args[0], args.slice(1)]);
      const out = args[0] === "languages" ? [{ id: "zh-CN", name: "中文" }] : args[0] === "read" ? "转好的字" : args[0] === "open" ? { format: "srt", note: "", cues: [[1, 2.5, "第一句"], [60, 62, "最后一句"]] } : true;
      return { code: 0, out: JSON.stringify(out), err: "" };
    },
    "program.start": async ({ name }: any) => (said.push(["start", name]), ++id),
    "program.write": async (data: any) => (said.push(["work", JSON.parse(data.text)]), true),
    "program.stop": async () => null,
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 980, height: 680, host: { handlers } } as never);
  const run = (command: string, files?: string[]) => app.host.send("run", { command, input: files ? { files } : null } as never);
  const finish = (done: unknown[]) => app.host.send("program.line", { id, line: JSON.stringify({ done }) } as never);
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
  await app.press("role:radio[字幕 SRT]");
  await app.press("role:button[转写 2 个]");
  await app.waitUntil(() => ran("work").length === 1);
  expect(ran("work")[0]).toEqual({ language: "", format: "srt", hints: [], files: ["/录音/访谈.m4a", "/录音/讲座.m4a"] });
  await finish([{ file: "/录音/访谈.m4a", out: "/录音/访谈.srt", note: "中文", size: 9 }, { file: "/录音/讲座.m4a", out: "/录音/讲座.srt", note: "中文", size: 9 }]);
  await app.waitFor("转好的字");
  await app.press("role:button[接着调字幕]");
  await app.waitFor("最后一句");
  await app.press("role:button[推后 0.5 秒]");
  await app.press("role:button[推后 0.1 秒]");
  await app.waitFor("0:01.60");
  await app.press("role:button[存成新文件]");
  await app.waitUntil(() => ran("work").length === 2);
  expect([ran("start"), ran("work")[1]]).toEqual([["transcribe", "subtitles"], { shift: 0.6, speed: 1, format: "", to: "", files: ["/录音/访谈.srt"] }]);
  // 换一个来调，从头开始，不带上一个的
  await finish([{ file: "/录音/访谈.srt", out: "/录音/访谈 改过.srt", note: "" }]);
  await app.press("role:option[讲座.m4a]");
  await app.press("role:button[接着调字幕]");
  await app.waitFor("role:option[讲座.srt]");
  expect([app.count("role:option[访谈.srt]"), app.shows("0:01.60")]).toEqual([0, false]);
});
test("再加新的只做新的；改了选项都重做", async () => {
  const found: string[] = [];
  const { app, ran, run, finish } = await start(found);
  await run("make", ["/录音/甲.m4a"]);
  await app.press("role:button[转成文字]");
  await app.waitUntil(() => ran("work").length === 1);
  await finish([{ file: "/录音/甲.m4a", out: "/录音/甲.txt", note: "中文" }]);
  await app.waitFor("转好的字");
  expect(app.shows("role:button[转成文字]")).toBe(false);
  found.push("/录音/乙.m4a");
  await run("make");
  await app.press("role:button[转成文字]");
  await app.waitUntil(() => ran("work").length === 2);
  expect(ran("work")[1].files).toEqual(["/录音/乙.m4a"]);
  await finish([{ file: "/录音/乙.m4a", failed: "没有听到说话" }]);
  await app.press("role:radio[带时间的文字]");
  await app.waitFor("role:button[转写 2 个]");
});
test("字幕交给转写也认得，到字幕那一页；秒数写错了不做", async () => {
  const { app, ran, run } = await start(["/片/甲.srt", "/片/乙.ass"]);
  await run("make");
  await app.waitFor("role:button[存 2 个新文件]");
  await app.type("label:推后几秒，提前写负数", "一秒");
  await app.press("role:button[存 2 个新文件]");
  expect(app.count("秒数写成 1.5 或 -2 这样")).toBe(2);
  expect(ran("work").length).toBe(0);
});
