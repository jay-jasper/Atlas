import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

async function start(placed = true) {
  let id = "";
  let answer: (text: string) => void = () => {};
  const said = [{ id: 7, text: "明天下午三点开会，记得带上合同和上次的会议记录，还有新的报价单", at: 1 }];
  const atlas = fake({
    manifest, "speech.languages": [{ id: "en-US", name: "英语" }, { id: "zh-CN", name: "普通话" }], "audio.mics": [{ id: "m1", name: "内建麦克风" }],
    "db.run": (steps: any[]) => steps.map(({ sql }) => (sql.startsWith("SELECT id") ? said : [])), "clipboard.write": null,
    "speech.dictate": (data: any) => { id = data.job; return null; }, "job.tell": true, "ai.ask": () => new Promise((done) => { answer = (text) => done({ text, cut: false, link: "a" }); }),
  });
  const app = await open("./App.tsx", { platform: "macos", width: 980, height: 660, host: atlas.host });
  await app.host.send("look", { chinese: true, bar: placed } as never);
  await app.wait(150);
  const send = async (name: string, data: object) => { await app.host.send(name, data as never); await app.wait(80); };
  const menu = (title: string) => (atlas.calls("menuBar.menu").at(-1)?.items as any[]).find((one) => one.title === title);
  return { atlas, send, hear: (what: object) => send("job", { id, what: { say: what } }), answer: async (text: string) => { answer(text); await app.wait(80); }, bar: () => atlas.calls("menuBar.set").at(-1), menu, told: () => atlas.calls("job.tell").map((one) => one.data) };
}

test("没放到菜单栏：不画，也不问语言", async () => {
  const { atlas } = await start(false);
  expect(["menuBar.set", "menuBar.menu", "speech.languages", "audio.mics"].flatMap((name) => atlas.calls(name))).toEqual([]);
});
test("点一下开始说；右键换语言和麦克风，选着的打勾", async () => {
  const { send, menu, told } = await start();
  await send("run", { command: "talk", input: null });
  expect(told().some((one) => one.do === "toggle")).toBe(true);
  await send("barItem", { id: "language en-US" });
  expect([told().at(-1).language, menu("语音语言").items.map((one: any) => [one.title, one.on])]).toEqual(["en-US", [["普通话", false], ["英语", true]]]);
  await send("barItem", { id: "mic m1" });
  await send("barItem", { id: "mic " });
  expect([told().at(-1).mic, menu("麦克风").items[0].on]).toEqual(["", true]);
});
test("正在听时变红，取消了马上恢复", async () => {
  const { hear, bar } = await start();
  await hear({ listening: true });
  expect(bar().parts).toEqual([{ symbol: "mic.fill", color: "red" }]);
  await hear({ listening: false });
  expect(bar().parts).toBe(undefined);
});
test("最近说过的能复制整句，菜单里只写开头", async () => {
  const { atlas, send, menu } = await start();
  const [one] = menu("复制最近的听写").items;
  expect([one.id, [...one.title].length]).toEqual(["copy 7", 25]);
  await send("barItem", { id: one.id });
  expect(atlas.calls("clipboard.write")[0].text).toContain("新的报价单");
});
test("AI 整理时转圈，完了停；系统不让听按键时画出来", async () => {
  const { send, hear, answer, bar } = await start();
  await send("barItem", { id: "tidy" });
  await hear({ heard: "嗯我明天下午到公司" });
  expect(bar().busy).toBe(true);
  await answer("我明天下午到公司。");
  expect(bar().busy).toBe(undefined);
  await hear({ access: false });
  expect(bar().parts[1]).toEqual({ symbol: "exclamationmark.triangle" });
  await hear({ access: true });
  expect(bar().parts).toBe(undefined);
});
