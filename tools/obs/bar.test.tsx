import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";
import { barNow, idle, menuOf, unknown } from "./bar";
import type { State } from "./link";

const PLACE = { icon: { x: 900, y: 0, width: 60, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } };
const off = { on: false, paused: false, seconds: 0 };
const live = (more: Partial<State> = {}): State & { at: number } => ({ state: "connected", scenes: ["开场", "屏幕"], current: "屏幕", record: off, stream: off, at: 1000, ...more });
async function start(placed = true) {
  const atlas = fake({ manifest, "secrets.has": false, "ui.open": null });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 440, host: atlas.host });
  await app.host.send("look", { chinese: true, bar: placed } as never);
  await app.wait(80);
  return { app, atlas, send: async (name: string, data: object) => { await app.host.send(name, data as never); await app.wait(80); } };
}

test("没放到菜单栏：不画；放了也不自己去连 OBS", async () => {
  const gone = await start(false);
  expect([gone.atlas.calls("menuBar.set"), gone.atlas.calls("menuBar.menu")]).toEqual([[], []]);
  const { atlas } = await start();
  expect(atlas.calls("menuBar.set")).toEqual([{ tip: "点击查看 OBS 状态和场景" }]);
});
test("在录、在播时写时间，自己往后数；暂停不数，重连是橙的", () => {
  expect(barNow(live({ record: { on: true, paused: false, seconds: 61 } }), 4000).parts).toEqual([{ symbol: "record.circle", color: "red" }, { text: "1:04", wide: "0:00" }]);
  expect(barNow(live({ record: { on: true, paused: true, seconds: 61 } }), 9000).parts).toEqual([{ symbol: "pause" }, { text: "1:01", wide: "0:00" }]);
  const both = barNow(live({ record: { on: true, paused: false, seconds: 5 }, stream: { on: true, paused: true, seconds: 700 } }), 1000);
  expect([both.parts!.length, both.small]).toEqual([4, { icon: "assets/stream.svg", color: "orange" }]);
  expect(barNow(live(), 1000).parts).toBe(undefined);
});
test("快被停掉时换成问号，不留一个不走的时间", () => {
  expect([idle(0, 4 * 60_000), idle(0, 4.6 * 60_000)]).toEqual([false, true]);
  expect([unknown().keep, JSON.stringify(unknown().parts)]).toEqual([true, '[{"icon":"assets/bar.svg"},{"text":"?"}]']);
});
test("右键：连着才列场景，正在用的打勾；在录时多一项暂停", () => {
  const of = (s: State) => menuOf(s) as any[];
  expect(of({ state: "idle" }).some((one) => one.items)).toBe(false);
  expect(of(live()).find((one) => one.items).items.map((one: any) => [one.title, one.on])).toEqual([["开场", false], ["屏幕", true]]);
  expect(of(live({ record: { on: true, paused: false, seconds: 1 } })).some((one) => one.id === "hold")).toBe(true);
  expect(of(live()).filter((one) => one !== "-" && !one.symbol && !one.icon)).toEqual([]);
});
test("小窗：在录着就写时间，点场景切过去，图标也跟着写；没预选的", async () => {
  const atlas = fake({ manifest, "ui.open": null });
  const app = await open("./glance.stage.tsx", { platform: "macos", width: 800, height: 440, host: atlas.host });
  await app.host.send("look", { chinese: true, bar: true } as never);
  await app.wait(60);
  await app.host.send("bar", PLACE as never);
  await app.waitFor("role:button[开场]");
  expect([app.texts().some((one) => one.startsWith("1:0")), app.shows("正在使用"), app.shows("role:button[停止]"), app.shows("role:button[开始…]")]).toEqual([true, true, true, true]);
  expect(atlas.calls("menuBar.set").at(-1).parts[0]).toEqual({ symbol: "record.circle", color: "red" });
  await app.press("role:button[开场]");
  await app.waitUntil(() => atlas.calls("menuBar.menu").at(-1).items.find((one: any) => one.items)?.items[0].on === true);
});
test("小窗：不让连就说原因，给重试和设置", async () => {
  const atlas = fake({ manifest, "network.add": false, "ui.open": null, "secrets.has": false, "db.run": (steps: any[]) => steps.map(({ sql }) => (sql.startsWith("SELECT value") ? [{ value: JSON.stringify({ host: "192.168.1.9", port: "4455" }) }] : [])) });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 440, host: atlas.host });
  await app.host.send("look", { chinese: true, bar: true } as never);
  await app.host.send("bar", PLACE as never);
  await app.waitFor("未获准连接此地址");
  await app.press("role:button[连接设置…]");
  await app.wait(40);
  expect(atlas.calls("ui.open").map((one) => one.command)).toEqual(["setup"]);
});
