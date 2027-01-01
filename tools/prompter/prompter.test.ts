import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

const DAY = "大家好，今天说三件事。\n\n第二段从这里开始。";
/** 假的 Atlas：记下写进数据库的稿子和送给提词窗的话。 */
async function use(kept: unknown[], input: object | null, options: object = {}, refuse = false, platform = "macos") {
  const [wrote, sent, ran, toasts]: [any[], any[], string[], string[]] = [[], [], [], []];
  const nothing = Object.fromEntries(["tool.ready", "tool.problem", "ui.set", "ui.window", "ui.close"].map((name) => [name, null]));
  const app = await open("./App.tsx", { platform, locale: "zh-CN", width: 1000, height: 740, host: { handlers: {
    ...nothing, "settings.all": {}, "commands.hotkeyList": [], "ui.toast": async (data: any) => void toasts.push(data.text),
    "db.run": async (steps: any[]) => steps.map(({ sql, params }) => {
      if (sql.startsWith("INSERT") && params[0] === "scripts") wrote.push(JSON.parse(params[1]));
      return !sql.startsWith("SELECT value") ? [] : params[0] === "scripts" ? [{ value: JSON.stringify(kept) }] : params[0] === "options" ? [{ value: JSON.stringify(options) }] : [];
    }),
    "speech.ready": { language: "zh-CN", name: "中文", pack: "ready", mic: "yes" }, "speech.languages": [], "audio.mics": [],
    "audio.allowMic": async () => { ran.push("allow"); if (refuse) throw new Error("denied:microphone"); return true; },
    "overlay.prompter": async (data: any) => { sent.push(data); return null; },
    "job.tell": async ({ data }: any) => { sent.push(data); return true; }, "job.stop": async ({ id }: any) => void ran.push(`stop ${sent.findIndex((one) => one.job === id)}`),
  } } } as never);
  await app.wait(200);
  if (input) { await app.host.send("run", input as never); await app.wait(400); }
  return { app, wrote, sent, ran, toasts };
}

test("以前存的稿子还在；点一段从那里开始；提词窗里改的快慢记得住", async () => {
  const { app, sent, ran } = await use([{ id: "1", title: "旧稿", text: DAY }], { command: "desk", input: null }, { pace: 1.5 });
  expect(app.shows("role:tab[旧稿]")).toBe(true);
  await app.press("role:button[从 0:01 开始]");
  await app.wait(200);
  expect(sent[0]).toMatchObject({ text: DAY, at: DAY.indexOf("第二段"), now: { pace: 1.5, mode: "even" } });
  await app.host.send("job", { id: sent[0].job, what: { say: { pace: 1.65 } } } as never);
  await app.wait(100);
  expect(app.shows("text:396 字/分")).toBe(true);
  // 没碰过跟读，不问麦克风
  expect(ran.includes("allow")).toBe(false);
  await app.press("role:radio[跟读]");
  await app.wait(200);
  expect(ran.includes("allow")).toBe(true);
  expect(sent.at(-1)).toEqual({ mode: "follow" });
});
test("Windows 上没有跟读，别的走法还在", async () => {
  const { app } = await use([{ id: "1", title: "一", text: "一一" }], { command: "desk", input: null }, {}, false, "windows");
  expect(["匀速", "出声时滚动", "跟读"].map((name) => app.shows(`role:radio[${name}]`))).toEqual([true, true, false]);
});
test("Windows 上没有跟读的命令，设置里也没有朗读语言；只有图标的按钮也画得出来", async () => {
  expect(manifest.commands.find((one) => one.id === "follow")!.platforms).toEqual(["macos"]);
  const { app } = await use([{ id: "1", title: "一", text: "一一" }], { command: "prefs", input: null }, {}, false, "windows");
  await app.waitFor("麦克风");
  expect([app.shows("朗读语言"), app.host.calls().filter((one) => one.name === "speech.languages").length]).toEqual([false, 0]);
  const desk = await use([{ id: "1", title: "一", text: "一一" }], { command: "desk", input: null }, {}, false, "windows");
  expect(["role:button[新建稿子]", "\uE70F", "role:button[减慢]", "\uE738", "role:button[加快]", "\uE710"].map((one) => desk.app.shows(one))).toEqual([true, true, true, true, true, true]);
});
test("写的自动存；删了能撤销，回到原来的位置", async () => {
  const { app, wrote } = await use([{ id: "1", title: "一", text: "一一" }, { id: "2", title: "二", text: "二二" }], { command: "desk", input: { id: "2" } });
  await app.type("label:标题", "改过");
  await app.wait(800);
  expect(wrote.at(-1)[1].title).toContain("改过");
  await app.press("role:button[删除这份稿子]");
  await app.wait(200);
  expect(wrote.at(-1).map((one: any) => one.id)).toEqual(["1"]);
  await app.press("role:button[撤销]");
  await app.wait(200);
  expect(wrote.at(-1).map((one: any) => one.id)).toEqual(["1", "2"]);
});
test("命令：没有稿子就去写；没开着时说一声；跟读没开着就记下来", async () => {
  const none = await use([], { command: "again", input: null });
  expect(none.app.shows("label:标题")).toBe(true);
  expect(none.sent).toEqual([]);
  const { app, sent, toasts } = await use([{ id: "1", title: "一", text: "一一" }], { command: "pause", input: null });
  expect(toasts).toEqual(["提词器未打开"]);
  await app.host.send("run", { command: "follow", input: null } as never);
  await app.wait(200);
  await app.host.send("run", { command: "again", input: null } as never);
  await app.wait(200);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ text: "一一", now: { mode: "follow" } });
});
test("提词窗里打开跟读：先要麦克风再告诉它；没答应就说没有，按钮带去 Atlas", async () => {
  const one = await use([{ id: "1", title: "一", text: "一一" }], { command: "again", input: null });
  await one.app.host.send("job", { id: one.sent[0].job, what: { say: { ask: true } } } as never);
  await one.app.waitUntil(() => one.sent.length === 2);
  expect([one.ran, one.sent[1]]).toEqual([["allow"], { do: "listen" }]);
  // 用户在窗里关掉
  await one.app.host.send("job", { id: one.sent[0].job, what: { ended: null } } as never);
  await one.app.host.send("run", { command: "pause", input: null } as never);
  await one.app.waitUntil(() => one.toasts.length === 1);
  expect(one.toasts).toEqual(["提词器未打开"]);
  const no = await use([{ id: "1", title: "一", text: "一一" }], { command: "desk", input: null }, { mode: "follow" }, true);
  await no.app.press("role:button[开始]");
  await no.app.waitUntil(() => no.sent.length === 1);
  await no.app.host.send("job", { id: no.sent[0].job, what: { say: { ask: true } } } as never);
  await no.app.waitFor("没有麦克风权限，暂时匀速滚动。打开权限后即可使用。");
  expect(no.sent.at(-1)).toEqual({ do: "refused" });
});
