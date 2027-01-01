import { expect, open, test } from "nsh/test";

/** Mac 的下拉菜单在测试里点不开，换成那边的单选来点。 */
async function start(kept: Record<string, unknown> = {}, platform = "macos") {
  const [opened, set, toasts, stopped]: [any[], any[], string[], string[]] = [[], [], [], []];
  const app = await open("./App.tsx", { platform, locale: "zh-CN", host: { handlers: {
    "tool.ready": null, "ui.set": null, "ui.close": null, "settings.all": {}, "commands.hotkeyList": [], "ui.toast": async (data: any) => void toasts.push(data.text),
    "db.run": async (steps: any[]) => steps.map(({ sql, params }) => { if (sql.startsWith("INSERT")) kept[params[0]] = JSON.parse(params[1]); return sql.startsWith("SELECT") && params[0] in kept ? [{ value: JSON.stringify(kept[params[0]]) }] : []; }),
    "audio.apps": [{ id: "a.music", name: "音乐", playing: true }, { id: "a.call", name: "会议", playing: false }], "speech.languages": [{ id: "en-US", name: "英语" }, { id: "ja-JP", name: "日语" }],
    "overlay.captions": async (data: any) => (opened.push(data), null),
    "speech.ready": { language: "zh-CN", name: "中文", pack: "ready", mic: "yes" }, "language.translate": ["你好"],
    "job.tell": async (data: any) => (set.push(data), true), "job.stop": async ({ id }: any) => void stopped.push(id),
  } } } as never);
  const run = async (command: string) => { await app.host.send("run", { command, input: null } as never); await app.wait(60); };
  return { app, opened, set, toasts, stopped, run };
}

test("开、关；换大小当场换，换语言才重新听", async () => {
  const { app, opened, set, stopped, run } = await start({}, "windows");
  await run("toggle");
  expect(opened.map(({ from, language, now }) => ({ from, language, now }))).toEqual([{ from: "system", language: "en-US", now: { to: "zh-Hans", size: 22, through: false } }]);
  await run("setup");
  await app.waitFor("声音来源");
  expect(app.texts().some((one) => one.includes("会议"))).toBe(false);
  await app.press("role:radio[大]");
  await app.waitUntil(() => set.length === 1);
  expect([set[0].data, set[0].keep, opened.length]).toEqual([{ to: "zh-Hans", size: 30 }, true, 1]);
  await app.press("role:radio[日语]");
  await app.waitUntil(() => opened.length === 2);
  expect([opened[1].language, stopped]).toEqual(["ja-JP", [opened[0].job]]);
  await run("toggle");
  expect(stopped.length).toBe(2);
});
test("穿透能开能关；听不下去了说清楚", async () => {
  const { app, opened, set, toasts, run } = await start({ options: { source: "a.music", language: "en-US", to: "", size: 22 } });
  await run("through");
  await run("toggle");
  await run("through");
  await run("through");
  expect(set.map((one) => one.data.through)).toEqual([true, false]);
  await app.host.send("job", { id: opened[0].job, what: { ended: "gone:audio.app" } } as never);
  await app.waitUntil(() => toasts.length === 4);
  expect([toasts[0], toasts[3]]).toEqual(["实时字幕未打开", "此应用当前没有声音，请开始播放后重试"]);
});
