import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";
import { barNow, menuOf } from "./bar";

const ICON = { icon: "assets/bar.svg" };
const live = { names: ["电脑声音"], levels: [-12], at: 65, paused: false, saving: null };
async function start(placed = true) {
  let id = "";
  const held: unknown[] = []; // 一直录着：没人拿着的会被当成断了
  const atlas = fake({
    manifest, "audio.mics": [{ id: "m 1", name: "内建麦克风" }], "audio.apps": [{ id: "a.music", name: "音乐", playing: true }], "ui.open": null,
    "audio.record": ({ job }: any) => { id = job; return new Promise((done) => { held.push(done); }); }, "job.tell": true,
  });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 440, host: atlas.host });
  await app.host.send("look", { chinese: true, bar: placed } as never);
  await app.wait(80);
  const send = async (name: string, data: object) => { await app.host.send(name, data as never); await app.wait(80); };
  return { atlas, send, run: (command: string, text?: string) => send("run", { command, input: text === undefined ? null : { text } }), say: (what: object) => send("job", { id, what: { say: what } }), bar: () => atlas.calls("menuBar.set").at(-1), told: () => atlas.calls("job.tell").map((one) => one.data.do) };
}

test("没放到菜单栏：不画，也不去找麦克风", async () => {
  const { atlas } = await start(false);
  expect([atlas.calls("menuBar.set"), atlas.calls("audio.mics"), atlas.calls("audio.apps")]).toEqual([[], [], []]);
});
test("没录时点开录音页；录着时红色加时间，中键暂停，再点停下", async () => {
  const { atlas, send, run, say, bar, told } = await start();
  await run("press");
  expect(atlas.calls("ui.open").map((one) => one.command)).toEqual(["show"]);
  await send("barMiddle", {});
  expect(told()).toEqual([]);
  await run("toggle");
  await say({ began: ["电脑声音"] });
  await say({ levels: [-12], at: 65 });
  expect([bar().alert, bar().parts]).toEqual([true, [ICON, { text: "1:05", wide: "0:00" }]]);
  const count = atlas.calls("menuBar.set").length;
  await say({ levels: [-20], at: 65.4 });
  expect(atlas.calls("menuBar.set").length).toBe(count); // 字没变就不发
  await send("barMiddle", {});
  await say({ paused: true });
  expect([bar().alert, bar().parts[0]]).toEqual([false, { symbol: "pause" }]);
  await run("press");
  expect(told()).toEqual(["pause", "finish"]);
});
test("右键选录什么，下次就照它录", async () => {
  const { atlas, run } = await start();
  await run("pick", "from a.music");
  await run("pick", "mic m 1");
  await run("pick", "split");
  await run("toggle");
  expect([atlas.calls("audio.record")[0].tracks, atlas.calls("audio.record")[0].split]).toEqual([[{ from: "a.music", name: "音乐" }, { from: "mic", name: "麦克风", id: "m 1" }], true]);
});
test("正在保存时转圈；菜单里选着的打勾，每一项都有图标", () => {
  expect([barNow({ ...live, saving: 0.4 }).busy, barNow(null).parts]).toEqual([true, undefined]);
  const o = { system: false, app: "a.gone", appName: "播客", mic: "", split: false };
  const menu = menuOf(o, null, [{ id: "a.music", name: "音乐" }], []) as any[];
  expect(menu.find((one) => one.title === "电脑声音").items.filter((one: any) => one.on).map((one: any) => one.title)).toEqual(["仅 播客"]);
  expect([...menu, ...(menuOf(o, live, [], []) as any[])].filter((one) => one !== "-" && !one.symbol)).toEqual([]);
});
