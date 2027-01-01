import { type FakeOptions, fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

/** `bar` 是用户放没放图标。 */
async function start(options: FakeOptions = {}, bar = true) {
  const atlas = fake({ manifest, "input.show": null, "overlay.pointer": null, "overlay.draw": null, "system.awake": true, "system.stage": null, "system.unstage": [], ...options });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 600, host: { ...atlas.host, params: { chinese: true, bar } } } as never);
  const send = async (name: string, data: unknown = null) => { await app.host.send(name, data as never); await app.wait(60); };
  /** 图标和菜单最后是什么样。 */
  const shown = () => atlas.calls("menuBar.set").at(-1);
  const menu = () => atlas.calls("menuBar.menu").at(-1)?.items;
  await app.wait(60);
  return { app, atlas, send, shown, menu, drop: (...files: string[]) => send("barDrop", { which: "", files }), pick: (id: string) => send("barItem", { which: "", id }), run: (command: string) => send("run", { command, input: null }) };
}

const QUIET = { awake: false, icons: false, focus: false };
const ticked = (one: Awaited<ReturnType<typeof start>>) => one.menu().filter((item: any) => item.on).map((item: any) => item.command);

test("开始演示变成实心，结束变回去；没放图标就不说", async () => {
  const one = await start({ settings: QUIET });
  expect(one.shown()).toEqual({ tip: "未在演示" });
  await one.run("toggle");
  expect([one.shown(), one.menu()[0].title]).toEqual([{ parts: [{ icon: "assets/on.svg" }], tip: "正在演示" }, "结束演示模式"]);
  await one.run("toggle");
  expect([one.shown(), one.menu()[0].title]).toEqual([{ tip: "未在演示" }, "开始演示模式"]);
  const none = await start({ settings: QUIET }, false);
  await none.run("toggle");
  expect([none.atlas.calls("menuBar.set"), none.atlas.calls("menuBar.menu")]).toEqual([[], []]);
});
test("单独开的辅助在菜单里打勾，不算在演示", async () => {
  const one = await start({ settings: QUIET });
  await one.run("spot");
  await one.run("draw");
  expect([one.shown(), ticked(one)]).toEqual([{ tip: "已打开：聚光灯" }, ["spot", "draw"]]);
  await one.run("spot");
  expect(ticked(one)).toEqual(["draw"]);
});
