import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

/** `has` 是模型下载过了；`options` 是存着的设置；`answers` 是小窗里依次点了第几个。 */
async function start({ has = true, options = {} as object, answers = [] as (number | null)[], platform = "windows" as "windows" | "macos" } = {}) {
  let id = "";
  let got = has;
  const atlas = fake({
    manifest, "speech.languages": [{ id: "en-US", name: "英语（美国）" }, { id: "zh-CN", name: "中文（中国大陆）" }], "audio.mics": [],
    "db.run": (steps: any[]) => steps.map(({ sql, params }) => (sql.startsWith("SELECT value") && params[0] === "options" ? [{ value: JSON.stringify(options) }] : [])),
    "speech.ready": () => ({ language: "zh-CN", name: "中文", pack: got ? "ready" : "download", mic: "yes" }),
    "speech.fetch": () => { got = true; return null; },
    "speech.dictate": (data: any) => { id = data.job; return null; }, "job.tell": true, "ui.ask": () => answers.shift() ?? null,
  });
  const app = await open("./App.tsx", { platform, locale: "zh-CN", width: 980, height: 900, host: atlas.host } as never);
  await app.wait(150);
  const run = async (command: string) => { await app.host.send("run", { command, input: null } as never); await app.wait(150); };
  const hear = async (what: object) => { await app.host.send("job", { id, what: { say: what } } as never); await app.wait(100); };
  return { app, atlas, run, hear, told: () => atlas.calls("job.tell").map((one) => one.data), toggles: () => atlas.calls("job.tell").filter((one) => one.data.do === "toggle").length };
}

test("窗口里先下载模型；键名按 Windows 写，没有收不到的 Fn", async () => {
  const { app, atlas, run, told } = await start({ has: false });
  await run("desk");
  await app.waitFor("需要先下载语音识别模型（约 150 MB），之后可离线使用");
  await app.waitFor("按住右侧 Alt 说话，松开即可输入");
  expect(["右侧 Alt", "右侧 Win", "右侧 Ctrl", "Fn"].map((name) => app.shows(`role:radio[${name}]`))).toEqual([true, true, true, false]);
  expect(atlas.calls("speech.fetch").length).toBe(0);
  await app.press("role:button[下载]");
  await app.waitUntil(() => !app.shows("id:download"));
  expect(atlas.calls("speech.fetch").length).toBe(1);
  await app.press("role:radio[右侧 Ctrl]");
  await app.waitFor("按住右侧 Ctrl 说话，松开即可输入");
  expect(told().at(-1).key).toBe("right-control");
});
test("用命令开始：没下载过先问，下完不自己开始听", async () => {
  const { app, atlas, run, toggles } = await start({ has: false, answers: [1, 0] });
  await run("talk");
  expect([atlas.calls("ui.ask").length, atlas.calls("speech.fetch").length, toggles()]).toEqual([1, 0, 0]);
  await run("talk");
  await app.waitUntil(() => atlas.toasts().length === 1);
  expect([atlas.calls("speech.fetch").length, toggles(), atlas.toasts()]).toEqual([1, 0, ["语音识别模型已下载，可以开始语音输入"]]);
  await run("talk");
  expect([atlas.calls("ui.ask").length, toggles()]).toEqual([2, 1]);
});
test("按住键说话时没下载过：不弹窗，告诉他去哪里下载；别的问题照实说", async () => {
  const { atlas, hear } = await start({ has: false });
  await hear({ problem: "failed:speech.download" });
  expect([atlas.toasts(), atlas.calls("ui.ask").length]).toEqual([["请先打开“语音输入”，下载语音识别模型（约 150 MB）"], 0]);
  const ready = await start();
  await ready.hear({ problem: "failed:speech.secret" });
  expect(ready.atlas.toasts()).toEqual(["正在输入密码，语音输入已暂停"]);
});
test("没打出来时按 Windows 的说法说", async () => {
  const { atlas, hear } = await start();
  await hear({ text: "你好", typed: false });
  await hear({ text: "你好", typed: false, moved: "记事本" });
  expect(atlas.toasts()).toEqual(["文字已复制，按 Ctrl+V 粘贴。密码框和以管理员身份运行的应用不支持直接输入", "你离开了“记事本”，因此未输入。文字已复制，按 Ctrl+V 粘贴"]);
});
test("存着 Fn 的当作没选键，仍可用命令", async () => {
  const { app, atlas, run, told } = await start({ options: { key: "fn" } });
  expect(atlas.calls("speech.dictate").length).toBe(0);
  await run("desk");
  await app.waitFor("使用命令或快捷键开始和结束");
  await run("talk");
  expect([atlas.calls("speech.dictate")[0].now.key, told().at(-1)]).toEqual(["", { do: "toggle" }]);
});
test("悬浮条拖到哪，马上告诉听写的程序，下一次就在那里", async () => {
  for (const platform of ["windows", "macos"] as const) {
    const { hear, told } = await start({ platform });
    await hear({ place: [30, 40] });
    expect(told().at(-1).place).toEqual([30, 40]);
  }
});
test("Mac 上不看模型，也不问", async () => {
  const { atlas, run, toggles, app } = await start({ has: false, platform: "macos" });
  await run("talk");
  await run("desk");
  await app.waitFor("按住右侧 ⌥ 说话，松开即可输入");
  expect([toggles(), atlas.calls("speech.ready").length, atlas.calls("ui.ask").length, app.shows("role:radio[Fn]")]).toEqual([1, 0, 0, true]);
});
