import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";
import { barNow, cut, menuOf, turner } from "./bar";

const PLACE = { icon: { x: 900, y: 0, width: 60, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } };
const song = { title: "晴天", artist: "周杰伦", rate: 1, at: 83, when: Date.now() / 1000, length: 269, cover: "", thumb: "", app: "a.music", from: { name: "音乐", icon: "" } };
async function start(placed = true) {
  let job = "";
  const atlas = fake({ manifest, "media.onNow": (data: any) => { job = data.job; return null; }, "media.press": null, "apps.open": true });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 440, host: atlas.host });
  await app.host.send("look", { chinese: true, bar: placed } as never);
  await app.wait(60);
  const send = async (name: string, data: object) => { await app.host.send(name, data as never); await app.wait(40); };
  return { app, atlas, send, now: (one: object) => send("job", { id: job, what: { say: one } }), end: () => send("job", { id: job, what: { ended: "failed:stopped" } }), bar: () => atlas.calls("menuBar.set").at(-1) };
}

test("没放到菜单栏：什么都不画", async () => {
  const { atlas, now } = await start(false);
  await now(song);
  expect([atlas.calls("menuBar.set"), atlas.calls("menuBar.menu")]).toEqual([[], []]);
});
test("旁边写歌名，暂停变灰；没在放只有图标；听不到了说明原因", async () => {
  const { now, end, bar } = await start();
  await now(song);
  expect(bar().parts).toEqual([{ icon: "assets/bar.svg" }, { text: "晴天" }]);
  await now({ ...song, rate: 0 });
  expect([bar().parts, bar().small]).toEqual([[{ symbol: "pause" }, { text: "晴天", color: "gray" }], { symbol: "pause" }]);
  await now({ none: true });
  expect([bar().parts, bar().tip]).toEqual([undefined, "没有正在播放的内容"]);
  await end();
  expect(bar().parts[1]).toEqual({ symbol: "exclamationmark.triangle" });
});
test("中键暂停；滚够了换一首，接着滚不再换；右键里选旁边写什么、打开应用", async () => {
  const { atlas, now, send } = await start();
  await now(song);
  await send("barMiddle", {});
  for (let i = 0; i < 9; i++) await app_(send);
  expect(atlas.calls("media.press")).toEqual([{ what: "toggle" }, { what: "next" }]);
  await send("barItem", { id: "beside both" });
  await send("barItem", { id: "open" });
  expect([atlas.calls("settings.set"), atlas.calls("apps.open").map((one) => one.id)]).toEqual([[{ id: "beside", value: "both" }], ["a.music"]]);
});
const app_ = (send: (name: string, data: object) => Promise<void>) => send("barScroll", { steps: -1 });
test("小窗：歌名、进度、三个按钮，没有预选的；没在放也有样子", async () => {
  const { app, atlas, now, send } = await start();
  await send("bar", PLACE);
  expect(app.shows("没有正在播放的内容。播放歌曲或视频后会显示在这里")).toBe(true);
  await now(song);
  expect([app.shows("晴天"), app.shows("来自 音乐"), app.shows("4:29")]).toEqual([true, true, true]);
  await app.press("role:button[下一首]");
  await app.wait(40);
  expect(atlas.calls("media.press")).toEqual([{ what: "next" }]);
});
test("滚轮：轻轻一碰不算，换方向重新算，停一会儿才算下一次", () => {
  const turn = turner();
  expect([turn(-1, 0), turn(-1, 50), turn(-1, 100), turn(-1, 150), turn(-5, 300)]).toEqual([null, null, "next", null, null]);
  expect([turn(1, 1000), turn(1, 1050), turn(-1, 1100), turn(1, 1150), turn(2, 1200)]).toEqual([null, null, null, null, "previous"]);
});
test("长歌名截短，汉字算两格；菜单每一项都有图标", () => {
  expect([cut("晴天"), cut("一二三四五六七八九十一二三四五六"), cut("a".repeat(40)).length]).toEqual(["晴天", "一二三四五六七八九十一二三四…", 29]);
  expect(barNow(song, "both").parts![1]).toEqual({ text: "晴天 – 周杰伦" });
  expect(barNow(song, "none").parts!.length).toBe(1);
  expect(menuOf(song, "title").filter((one) => typeof one !== "string" && !one.symbol)).toEqual([]);
});
