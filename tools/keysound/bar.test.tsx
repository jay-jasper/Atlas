import { expect, test } from "nsh/test";
import manifest from "./atlas.json";
import { louder, menuOf } from "./bar";
import { start } from "./keysound.stage";

const ICON = { icon: "assets/bar.svg" };
const OFF = [{ ...ICON, color: "gray" }];

test("没放到菜单栏：开着也不画", async () => {
  const one = await start({ on: true }, { bar: false });
  expect([one.opened().length, one.icon(), one.menu()]).toEqual([1, undefined, undefined]);
});
test("中键开关：关着是灰的，开着旁边是音量", async () => {
  const one = await start();
  expect([one.icon().parts, one.icon().tip]).toEqual([OFF, "键盘音效已关闭"]);
  await one.send("barMiddle", {});
  expect([one.icon().parts, one.icon().small, one.icon().tip, one.opened().length]).toEqual([[ICON, { meter: 0.6 }], ICON, "键盘音效：茶轴，音量 60%", 1]);
  await one.send("barMiddle", {});
  expect([one.icon().parts, one.stopped(), one.atlas.toasts()]).toEqual([OFF, 1, []]);
});
test("滚好几格只改一次、响一声，滚的时候就看得到；关着时不管", async () => {
  const one = await start({ on: true });
  for (const steps of [1, 1, 1]) await one.app.host.send("barScroll", { steps } as never);
  await one.app.wait(20);
  expect([one.icon().small, one.told()]).toEqual([{ meter: 0.75 }, []]);
  await one.app.wait(350);
  expect([one.told(), one.options().volume, one.icon().small]).toEqual([[{ volume: 0.75, up: true, on: true }, { do: "sample" }], 0.75, ICON]);
  const off = await start();
  await off.send("barScroll", { steps: 2 });
  await off.app.wait(300);
  expect([off.opened(), off.icon().parts]).toEqual([[], OFF]);
});
test("右键选音色：选着的打勾；关着时只试听，不会打开", async () => {
  const one = await start();
  const chosen = () => one.menu().filter((item) => item.on).map((item) => item.title);
  expect([chosen(), one.menu()[0].title]).toEqual([["茶轴"], "打开键盘音效"]);
  await one.send("barItem", { id: "pack topre" });
  expect([chosen(), one.opened()[0].on, one.told(), one.icon().parts]).toEqual([["静电容"], false, [{ do: "sample" }], OFF]);
  await one.send("barItem", { id: "sample" });
  expect([one.opened().length, one.told().at(-1)]).toEqual([1, { do: "sample" }]);
});
test("停了：图标上有记号，写着原因，滚轮不管", async () => {
  const one = await start({ on: true });
  await one.ended("failed:replaced");
  expect([one.icon().parts, one.icon().tip]).toEqual([[ICON, { symbol: "exclamationmark.triangle" }], "已由另一个工具接管"]);
  await one.send("barScroll", { steps: 1 });
  await one.app.wait(300);
  expect(one.opened().length).toBe(1);
});
test("不越过两头；菜单每一项都有图标", () => {
  expect([louder(0.6, 1), louder(0.6, -3), louder(0.95, 9), louder(0.1, -9)]).toEqual([0.65, 0.45, 1, 0]);
  for (const item of [...menuOf({ on: true, pack: "topre", volume: 1, release: true }), ...manifest.menuBar.menu]) expect(item === "-" || Boolean((item as { symbol?: string }).symbol)).toBe(true);
});
