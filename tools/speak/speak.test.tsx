import { expect, open, test } from "nsh/test";

/** 假的 Atlas：句号断句，念什么、停什么都记下来，念完由测试说。 */
async function start(text = "第一句。第二句。第三句。") {
  const said: { from: number; speed: number; lines: string[] }[] = [];
  const toasts: string[] = [];
  const running = new Map<string, { done: () => void; fail: (why: string) => void }>();
  let last = "";
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", host: { handlers: {
    "tool.ready": null, "ui.set": null, "settings.all": {}, "activity.set": null, "activity.end": null, "commands.hotkeyList": [],
    "ui.toast": async (data: any) => void toasts.push(data.text),
    "db.run": async (steps: any[]) => steps.map(() => []),
    "clipboard.current": async () => text,
    "language.sentences": async ({ text }: any) => (text.match(/[^。]+。/g) ?? []).map((one: string) => ({ text: one, language: "zh-Hans" })),
    "speech.say": ({ from, speed, lines, job }: any) => {
      said.push({ from, speed, lines: lines.map((one: any) => one.text) });
      last = job;
      return new Promise((done, fail) => running.set(job, { done: () => done(true), fail: (why) => fail(new Error(why)) }));
    },
    "job.stop": async ({ id }: any) => running.get(id)?.fail("failed:stopped"),
  } } } as never);
  const run = async (command: string, input: object | null = null) => { await app.host.send("run", { command, input } as never); await app.wait(60); };
  return { app, said, toasts, run, last: () => running.get(last)!, line: (n: number) => app.host.send("job", { id: last, what: { say: { at: n } } } as never) };
}

test("念到哪亮哪；跳一句、暂停、换快慢都从那一句重新念", async () => {
  const { app, said, run, line } = await start();
  await run("read", { text: "第一句。第二句。第三句。" });
  await run("show");
  expect(said).toEqual([{ from: 0, speed: 1, lines: ["第一句。", "第二句。", "第三句。"] }]);
  await line(1);
  await app.waitFor("role:button[第二句。]");
  await app.press("role:button[第三句。]");
  await app.wait(40);
  expect(said.at(-1)!.from).toBe(2);
  await run("pause");
  expect(said.length).toBe(2);
  await run("pause");
  expect([said.length, said.at(-1)!.from]).toEqual([3, 2]);
});
test("排队：念完接着下一篇，插进来的先念，排着的还在", async () => {
  const { app, said, toasts, run, last } = await start();
  await run("read", { text: "甲。" });
  await run("add", { text: "乙。" });
  expect(toasts).toEqual(["已加入队列，前面还有 1 篇"]);
  await run("read", { text: "丙。" });
  expect(said.map((one) => one.lines[0])).toEqual(["甲。", "丙。"]);
  last().done();
  await app.wait(40);
  expect(said.at(-1)!.lines[0]).toBe("乙。");
  await run("stop");
  await run("stop");
  expect([said.length, toasts.at(-1)]).toEqual([3, "当前没有朗读内容"]);
});
test("能力程序断了，从那一句接着念；没有字的说一声", async () => {
  const { app, said, toasts, run, last, line } = await start("……");
  await run("read", { text: "甲。乙。" });
  await line(1);
  last().fail("failed:restarted");
  await app.wait(40);
  expect(said.map((one) => one.from)).toEqual([0, 1]);
  await run("clip");
  expect(toasts).toEqual(["没有可朗读的文字"]);
});
