import { expect, open, test } from "nsh/test";

/** 假的 Atlas：两路听写各一件活，说什么由测试给。`kept` 是真的存下来的。 */
async function start(options: Record<string, unknown> = {}, platform = "macos", more: Record<string, unknown> = {}) {
  const kept: any[][] = [];
  const dropped: string[] = [];
  const asked: any[] = [];
  const told: [string, string][] = [];
  const toasts: string[] = [];
  const jobs = new Map<string, { id: string; done: () => void; fail: (why: string) => void }>();
  const app = await open("./App.tsx", { platform, locale: "zh-CN", width: 1080, height: 720, host: { handlers: {
    "tool.ready": null, "ui.set": null, "ui.window": null, "settings.all": {}, "commands.hotkeyList": [], "tools.can": [], "activity.set": null, "activity.end": null,
    "ui.toast": async (data: any) => void toasts.push(data.text),
    "audio.mics": [], "audio.apps": [], "speech.languages": [{ id: "zh-CN", name: "中文" }],
    "speech.listen": ({ job, ...data }: any) => {
      asked.push(data);
      return new Promise((done, fail) => jobs.set(data.from === "mic" ? "me" : "them", { id: job, done: () => done(null), fail: (why) => fail(new Error(why)) }));
    },
    "job.tell": async ({ id, data }: any) => (told.push([[...jobs].find(([, one]) => one.id === id)![0], data.do]), true),
    "db.run": async (steps: any[]) => steps.map(({ sql, params }) => {
      if (sql.includes("INTO lines")) kept.push(params);
      if (sql.startsWith("DELETE FROM lines") && params.length === 2) dropped.push(params[1]);
      if (sql.startsWith("SELECT value")) return [{ value: JSON.stringify(params[0] === "fixes" ? [{ from: "小琳", to: "小林" }] : { language: "zh-CN", app: "", mic: "", words: "周予安，小林", agreed: true, ...options }) }];
      if (sql.startsWith("SELECT * FROM meetings WHERE id")) return [{ id: params[0], title: "会", began: 0, ended: null, notes: "" }];
      if (sql.startsWith("SELECT id, who")) return kept.map(([, id, who, at, text]) => ({ id, who, at, text }));
      return [];
    }),
    ...more,
  } } } as never);
  const say = (who: string, what: object) => app.host.send("job", { id: jobs.get(who)!.id, what: { say: what } } as never);
  await app.host.send("run", { command: "toggle", input: null } as never);
  return { app, kept, dropped, asked, told, toasts, jobs, say, line: (who: string, at: number, text: string) => say(who, { line: { from: at * 1000, to: (at + 3) * 1000, text } }) };
}

test("听错的词，记下来之前就改好；话筒里的回声不记，先记了的补着去掉", async () => {
  const { app, kept, dropped, asked, jobs, say, line } = await start();
  await app.waitUntil(() => jobs.size === 2);
  expect(asked.map((one) => [one.from, one.steady, one.words])).toEqual([["system", true, ["周予安", "小林"]], ["mic", true, ["周予安", "小林"]]]);
  await say("them", { began: true });
  await say("me", { began: true });
  await line("them", 5, "小琳说明天能给");
  await app.waitUntil(() => kept.length === 1);
  expect(kept[0]!.slice(1)).toEqual(["1", "them", 5000, "小林说明天能给"]);
  await line("me", 5.2, "小琳说明天能给");
  await line("me", 20, "那我们就下周三发新版");
  await line("them", 20.2, "那我们就下周三发新版");
  await app.waitUntil(() => kept.length === 3 && dropped.length === 1);
  expect([kept.slice(1).map((one) => [one[2], one[4]]), dropped]).toEqual([[["me", "那我们就下周三发新版"], ["them", "那我们就下周三发新版"]], ["3"]]);
});
test("暂停、结束说到两路；断了接着听，别的错就存好停下", async () => {
  const { app, asked, told, toasts, jobs, say, line } = await start();
  await app.waitUntil(() => jobs.size === 2);
  await say("them", { began: true });
  await say("me", { began: true });
  await line("them", 5, "先说时间。");
  await app.host.send("run", { command: "pause", input: null } as never);
  await app.waitUntil(() => told.length === 2);
  jobs.get("me")!.fail("failed:restarted");
  await app.waitUntil(() => asked.length === 3);
  // 断的时候暂停着，接上以后还是暂停
  await say("me", { began: true });
  await app.waitUntil(() => told.length === 3);
  await app.host.send("run", { command: "pause", input: null } as never);
  await app.waitUntil(() => told.length === 5);
  expect(told).toEqual([["them", "pause"], ["me", "pause"], ["me", "pause"], ["them", "resume"], ["me", "resume"]]);
  jobs.get("them")!.fail("system:audio");
  await app.waitUntil(() => told.length === 6);
  expect(told.at(-1)).toEqual(["me", "finish"]);
  jobs.get("me")!.done();
  await app.waitUntil(() => toasts.length === 1);
  expect(toasts[0]!.startsWith("系统不允许 Atlas 获取电脑的声音")).toBe(true);
});
test("只听一边也行", async () => {
  const { app, asked, jobs } = await start({ app: "none", mic: "m1" });
  await app.waitUntil(() => jobs.size === 1);
  expect([asked[0].from, asked[0].mic]).toEqual(["mic", "m1"]);
});

/** Windows 上没下载过的样子，下载等着测试放行。 */
function model() {
  let has = false;
  const fetching: { done: () => void; fail: (why: string) => void; job: string }[] = [];
  return {
    fetching,
    handlers: {
      "speech.ready": async () => ({ language: "zh-CN", name: "中文", pack: has ? "ready" : "download", mic: "yes" }),
      "speech.fetch": ({ job }: any) => new Promise((done, fail) => fetching.push({ job, done: () => { has = true; done(null); }, fail: (why) => fail(new Error(why)) })),
      "job.stop": async ({ id }: any) => fetching.find((one) => one.job === id)?.fail("failed:stopped"),
    },
  };
}
test("Windows 上没下载过：从快捷键开始也先打开窗口问，点了才下，下完自动开始记", async () => {
  const { handlers, fetching } = model();
  const { app, asked, jobs } = await start({}, "windows", handlers);
  await app.waitFor("需要先下载语音识别模型（约 150 MB），之后可离线使用");
  expect([fetching.length, asked.length]).toEqual([0, 0]);
  // 正在问的时候再按一次，不会记两场
  await app.host.send("run", { command: "toggle", input: null } as never);
  await app.press("role:button[下载]");
  await app.waitUntil(() => fetching.length === 1);
  await app.host.send("job", { id: fetching[0]!.job, what: { progress: 0.5 } } as never);
  await app.waitFor("正在下载语音识别模型，50%");
  fetching[0]!.done();
  await app.waitUntil(() => jobs.size === 2);
  expect([asked.length, app.shows("id:download")]).toEqual([2, false]);
});
test("Windows 上下载到一半停下，就不记，回到“开始记录”", async () => {
  const { handlers, fetching } = model();
  const { app, asked, toasts } = await start({}, "windows", handlers);
  await app.press("role:button[下载]");
  await app.waitUntil(() => fetching.length === 1);
  await app.press("role:button[停止]");
  await app.waitFor("role:button[开始记录]");
  expect([asked.length, toasts]).toEqual([0, []]);
});
