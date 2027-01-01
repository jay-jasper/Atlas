import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

const PLACE = { icon: { x: 900, y: 0, width: 60, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } };
const zoom = { id: "us.zoom", name: "Zoom" };
async function start(placed = true, trusted: string[] = []) {
  let id = "";
  const past = [{ key: "a", kind: "cam", id: "a.face", name: "视频通话", from: 1_000, to: 61_000 }];
  const atlas = fake({
    manifest, "system.onSensors": (data: any) => { id = data.job; return null; }, "notify.show": true,
    "db.run": (steps: any[]) => steps.map(({ sql, params }) => (sql.startsWith("SELECT key") ? past : sql.startsWith("SELECT value") && params[0] === "trusted" ? [{ value: JSON.stringify(trusted) }] : [])),
  });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 440, host: atlas.host });
  await app.host.send("look", { chinese: true, bar: placed } as never);
  await app.wait(80);
  const send = async (name: string, data: object) => { await app.host.send(name, data as never); await app.wait(80); };
  return { app, atlas, send, using: (...all: object[]) => send("job", { id, what: { say: all } }), end: (why: string) => send("job", { id, what: { ended: why } }), bar: () => atlas.calls("menuBar.set").at(-1) };
}

test("没放到菜单栏：有应用在用也不画", async () => {
  const { atlas, using } = await start(false);
  await using({ kind: "microphone", ...zoom });
  expect([atlas.calls("menuBar.set"), atlas.calls("menuBar.menu")]).toEqual([[], []]);
});
test("用着时亮出那几样，要紧的在前；都停了变回眼睛", async () => {
  const { using, bar } = await start();
  expect([bar().parts, bar().tip.startsWith("尚无变化")]).toEqual([undefined, true]); // 系统还没说过，不说没有人在用
  await using({ kind: "microphone", ...zoom }, { kind: "camera", ...zoom }, { kind: "location", id: "a.map", name: "地图" });
  expect([bar().parts, bar().small]).toEqual([[{ symbol: "video.fill", color: "red" }, { symbol: "mic", color: "red" }, { symbol: "location" }], { symbol: "video.fill", color: "red" }]);
  expect(bar().tip).toBe("Zoom 正在使用麦克风\nZoom 正在使用摄像头\n地图 正在使用定位");
  await using();
  expect([bar().parts, bar().tip]).toEqual([undefined, "没有应用在使用麦克风、摄像头或录制屏幕"]);
});
test("说过不用提醒的照样画，不变红；读不到时说明原因，不当成没人用", async () => {
  const { using, end, bar } = await start(true, ["mic us.zoom"]);
  await using({ kind: "microphone", ...zoom });
  expect(bar().parts).toEqual([{ symbol: "mic" }]);
  await end("denied:log");
  expect([bar().parts[1], bar().tip.length > 5]).toEqual([{ symbol: "exclamationmark.triangle" }, true]);
});
test("小窗写是谁、从几点开始，下面是最近几次；右键换通知", async () => {
  const { app, atlas, send, using } = await start();
  await using({ kind: "screen", id: "a.rec", name: "录屏大师" });
  await send("bar", PLACE);
  await app.waitFor("视频通话 使用了摄像头");
  expect([app.shows("录屏大师"), app.texts().some((one) => one.startsWith("正在录制屏幕，开始于"))]).toEqual([true, true]);
  await send("barItem", { id: "all" });
  expect(atlas.calls("settings.set")).toEqual([{ id: "tell", value: "all" }]);
});
