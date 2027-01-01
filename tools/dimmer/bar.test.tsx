import { type FakeOptions, fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

/** `bar` 是用户放没放图标。 */
async function start(options: FakeOptions = {}, bar = true) {
  const atlas = fake({ manifest, ...options });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 600, host: { ...atlas.host, params: { chinese: true, bar } } } as never);
  const send = async (name: string, data: unknown = null) => { await app.host.send(name, data as never); await app.wait(60); };
  /** 图标和菜单最后是什么样。 */
  const shown = () => atlas.calls("menuBar.set").at(-1);
  const menu = () => atlas.calls("menuBar.menu").at(-1)?.items;
  await app.wait(60);
  return { app, atlas, send, shown, menu, drop: (...files: string[]) => send("barDrop", { which: "", files }), pick: (id: string) => send("barItem", { which: "", id }), run: (command: string) => send("run", { command, input: null }) };
}

const dark = (one: Awaited<ReturnType<typeof start>>) => one.atlas.calls<any>("overlay.dim").map((data) => data.dark);

test("点一下打开，旁边的量条是多暗；再点关掉", async () => {
  const one = await start({ "overlay.dim": true });
  expect(one.shown()).toEqual({ tip: "压暗已关闭" });
  await one.run("toggle");
  expect([dark(one), one.shown().parts[1], one.menu().filter((item: any) => item.on).map((item: any) => item.title)]).toEqual([[0.45], { meter: 0.45 }, ["中"]]);
  await one.run("toggle");
  expect([one.shown().parts, one.atlas.calls("job.stop").length]).toEqual([undefined, 1]);
});
test("滚好几格只换一次，不越过两头；关着时滚轮不管", async () => {
  const one = await start({ "overlay.dim": true });
  await one.send("barScroll", { which: "", steps: 3 });
  await one.app.wait(260);
  expect([dark(one), one.atlas.calls("settings.set")]).toEqual([[], []]);
  await one.run("toggle");
  for (const steps of [1, 1, 20]) await one.app.host.send("barScroll", { which: "", steps } as never);
  await one.app.wait(20);
  expect([dark(one), one.shown().parts[1]]).toEqual([[0.45], { meter: 0.9 }]);
  await one.app.wait(300);
  await one.send("settings", { depth: 90, on: false });
  expect([dark(one), one.atlas.calls("settings.set"), one.shown().parts[1]]).toEqual([[0.45, 0.9], [{ id: "depth", value: 90 }], { meter: 0.9 }]);
});
test("菜单里选多暗，关着就打开；没打开成不说开着；没放图标就不说", async () => {
  const one = await start({ "overlay.dim": true });
  await one.pick("level 70");
  expect([dark(one), one.atlas.calls("settings.set")]).toEqual([[0.7], [{ id: "depth", value: 70 }]]);
  const bad = await start({ "overlay.dim": () => { throw new Error("failed:no"); } });
  await bad.run("toggle");
  expect(bad.shown()).toEqual({ tip: "压暗已关闭" });
  const none = await start({ "overlay.dim": true }, false);
  await none.run("toggle");
  expect([none.atlas.calls("menuBar.set"), none.atlas.calls("menuBar.menu")]).toEqual([[], []]);
});
