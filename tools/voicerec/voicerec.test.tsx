import { expect, open, test } from "nsh/test";

/** 假的 Atlas：录什么、说了什么都记下来，录到哪由测试说。 */
async function start(kept: Record<string, unknown> = {}) {
  const [records, told, toasts, notes]: [any[], any[], string[], any[]] = [[], [], [], []];
  let recovered = 0;
  let id = "";
  let settle: { done: (what: unknown) => void; fail: (why: string) => void } | undefined;
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", host: { handlers: {
    "tool.ready": null, "ui.set": null, "ui.open": null, "settings.all": {}, "activity.set": null, "activity.end": null, "commands.hotkeyList": [], "tools.can": [],
    "ui.toast": async (data: any) => void toasts.push(data.text), "notify.show": async (data: any) => void notes.push(data.title),
    "db.run": async (steps: any[]) => steps.map(({ sql, params }) => { if (sql.startsWith("INSERT")) kept[params[0]] = JSON.parse(params[1]); return sql.startsWith("SELECT") && params[0] in kept ? [{ value: JSON.stringify(kept[params[0]]) }] : []; }),
    "audio.mics": [{ id: "m1", name: "内建麦克风" }], "audio.apps": [{ id: "a.music", name: "音乐", playing: true }],
    "audio.recover": async () => (recovered++, ["/音乐/Atlas/录音 旧.m4a"]),
    "audio.record": ({ job, ...data }: any) => {
      records.push(data);
      id = job;
      return new Promise((done, fail) => { settle = { done, fail: (why) => fail(new Error(why)) }; });
    },
    "job.tell": async ({ data }: any) => (told.push(data.do), true),
  } } } as never);
  await app.host.send("run", { command: "show", input: null } as never);
  const say = (what: object) => app.host.send("job", { id, what: { say: what } } as never);
  return { app, records, told, toasts, notes, kept, say, settle: () => settle!, recovered: () => recovered };
}

test("录选的应用和麦克风；暂停、停下都说到那一次；存好了写在界面上", async () => {
  const { app, records, told, toasts, kept, say, settle, recovered } = await start({ options: { system: false, app: "a.music", appName: "音乐", mic: "m1", split: true } });
  await app.press("role:button[开始录音]");
  await app.waitUntil(() => records.length === 1);
  expect(records[0].tracks).toEqual([{ from: "a.music", name: "音乐" }, { from: "mic", name: "麦克风", id: "m1" }]);
  expect([records[0].folder, records[0].split, records[0].mixed, /^录音 \d{4}-\d\d-\d\d \d\d\.\d\d$/.test(records[0].title)]).toEqual(["~/Music/Atlas", true, "合在一起", true]);
  await say({ began: ["音乐", "麦克风"] });
  await say({ levels: [-12, -60], at: 65 });
  await app.waitFor("1:05");
  expect(kept.open).toBe(true);
  await app.press("role:button[暂停]");
  await say({ paused: true });
  await app.press("role:button[继续]");
  await app.press("role:button[停止并存好]");
  expect(told).toEqual(["pause", "resume", "finish"]);
  await say({ saving: true });
  await app.waitFor("正在存 0%");
  settle().done({ files: ["/音乐/Atlas/录音 甲/合在一起.m4a"], because: "" });
  await app.waitFor("录好了：合在一起.m4a");
  expect([kept.open, toasts, recovered()]).toEqual([false, ["已存到 音乐/Atlas"], 0]);
});
test("录到一半程序断了，马上找回；硬盘满了自己停，发通知", async () => {
  const one = await start();
  await one.app.press("role:button[开始录音]");
  await one.app.waitUntil(() => one.records.length === 1);
  await one.say({ began: ["电脑的声音"] });
  await one.app.waitUntil(() => one.kept.open === true);
  one.settle().fail("failed:restarted");
  await one.app.waitFor("录好了：录音 旧.m4a");
  expect([one.recovered(), one.toasts, one.kept.open]).toEqual([1, ["录到一半断了，前面的已经存好"], false]);
  await one.app.press("role:button[开始录音]");
  await one.app.waitUntil(() => one.records.length === 2);
  await one.say({ began: ["电脑的声音"] });
  one.settle().done({ files: ["/a.m4a"], because: "limit:disk" });
  await one.app.waitUntil(() => one.notes.length === 1);
  expect(one.notes).toEqual(["录音停了：磁盘满了"]);
});
test("上次没录完，打开时才找回；没有就不问", async () => {
  const none = await start();
  await none.app.wait(100);
  expect(none.recovered()).toBe(0);
  const some = await start({ open: true });
  await some.app.waitFor("录好了：录音 旧.m4a");
  expect(some.toasts).toEqual(["上次没录完的已经存好"]);
});
