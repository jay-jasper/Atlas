import { expect, open, test } from "nsh/test";

const FIRST = { awake: true, icons: true, focus: false, withKeys: false, withHalo: false, withSpot: false, which: "combo", place: "bottom", color: "yellow", size: "24", ripple: true };
const SHOWN = ["input.show", "overlay.pointer", "overlay.draw", "screen.zoom", "system.awake", "system.stage"];
/** `refuse` 是用户没允许的。 */
async function start(settings: object = {}, refuse: string[] = []) {
  const said: [string, any][] = [];
  const jobs = new Map<string, string>();
  /** 登记以后 Atlas 会先说的一句。 */
  const first: Record<string, unknown> = { "input.show": { access: true }, "system.awake": true, "system.stage": { done: ["icons"], failed: [] } };
  const handlers = {
    "tool.ready": null, "tool.problem": null, "tool.left": null, "ui.set": null, "ui.window": null, "ui.close": null, "activity.set": null, "ui.guide": null, "settings.all": { ...FIRST, ...settings }, "commands.hotkeyList": [],
    "ui.toast": async (data: any) => (said.push(["toast", data.text]), null),
    "widget.set": async (data: any) => (said.push(["widget", data.rows.map((r: any) => r.id)]), null),
    "settings.set": async (data: unknown) => (said.push(["set", data]), null),
    ...Object.fromEntries(SHOWN.map((name) => [name, async ({ job, ...look }: any) => {
      if (refuse.includes(name)) throw new Error(`denied:${name}`);
      jobs.set(job, name);
      said.push(["open", name], ["look", look]);
      if (name in first) setTimeout(() => void app.host.send("job", { id: job, what: { say: first[name] } } as never), 5);
      return null;
    }])),
    "job.tell": async ({ id, data }: any) => (said.push(["change", [jobs.get(id), data]]), true),
    "job.stop": async ({ id }: any) => (said.push(["close", jobs.get(id)]), null),
    "system.unstage": async () => (said.push(["restore", null]), []),
    "system.stageReady": async () => (said.push(["ready", null]), { on: true, off: false }),
    "system.guide": true,
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1060, height: 740, host: { handlers } } as never);
  await app.wait(80);
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  const run = async (command: string) => { await app.host.send("run", { command, input: null }); await app.wait(80); };
  /** 最近一次开的这一样自己停了。 */
  const ends = async (name: string, why: string) => {
    await app.host.send("job", { id: [...jobs].findLast(([, one]) => one === name)![0], what: { ended: why } } as never);
    await app.wait(80);
  };
  return { app, of, run, ends };
}

test("只用按键显示：只开它自己，不碰桌面图标和勿扰", async () => {
  const { of, run } = await start();
  await run("keys");
  expect([of("open"), of("look"), of("toast").at(-1)]).toEqual([["input.show"], [{ all: false, place: "bottom" }], "按下的快捷键会显示在屏幕上"]);
  await run("keys");
  expect([of("close"), of("toast").at(-1), of("widget").at(-1)]).toEqual([["input.show"], "按键显示已关闭", []]);
});
test("光圈和聚光灯是同一层，都关了才收", async () => {
  const { of, run } = await start();
  for (const command of ["halo", "spot", "halo"]) await run(command);
  expect([of("open"), of("close"), of("change").at(-1)]).toEqual([["overlay.pointer"], [], ["overlay.pointer", { halo: false, spot: true, ripple: true, size: 24, color: "yellow" }]]);
  await run("spot");
  expect(of("close")).toEqual(["overlay.pointer"]);
});
test("开着时改样子，马上换", async () => {
  const { app, of, run } = await start();
  await run("keys");
  await app.host.send("settings", { ...FIRST, place: "top" } as never);
  await app.waitUntil(() => of("change").length === 1);
  expect([of("open"), of("change")]).toEqual([["input.show"], [["input.show", { all: false, place: "top" }]]]);
});
test("演示模式：一起打开选好的；结束时关掉它打开的，本来开着的留着；还能再开始", async () => {
  const { of, run } = await start({ withKeys: true, withHalo: true });
  await run("halo");
  await run("toggle");
  expect(of("open")).toEqual(["overlay.pointer", "input.show", "system.awake", "system.stage"]);
  expect([of("look").at(-2), of("look").at(-1), of("widget").at(-1), of("toast").at(-1)]).toEqual([{ screen: true }, { icons: true, focus: false }, ["stop", "keys", "halo"], "屏幕保持常亮，桌面图标已隐藏，按键显示已打开"]);
  await run("spot");
  await run("toggle");
  expect([of("close"), of("restore").length, of("widget").at(-1), of("toast").at(-1)]).toEqual([["input.show", "system.awake", "system.stage"], 1, ["halo"], "演示已结束，所有设置已恢复原样"]);
  await run("toggle");
  expect(of("open").filter((name: string) => name === "system.stage")).toHaveLength(2);
});
test("没选要改系统的，就不去动", async () => {
  const { of, run } = await start({ awake: false, icons: false, withSpot: true });
  await run("toggle");
  await run("toggle");
  expect([of("open"), of("close"), of("restore"), of("toast")]).toEqual([["overlay.pointer"], ["overlay.pointer"], [], ["演示模式已打开，聚光灯已打开", "演示已结束"]]);
});
test("没允许藏图标：别的照样开，说清哪样没成", async () => {
  const { of, run } = await start({}, ["system.stage"]);
  await run("toggle");
  expect(of("toast").at(-1)).toBe("屏幕保持常亮。未能隐藏桌面图标");
  await run("toggle");
  expect([of("close"), of("restore")]).toEqual([["system.awake"], []]);
});
test("Atlas 那边保持不下去了：结束演示，都还原", async () => {
  const { of, run, ends } = await start();
  await run("toggle");
  await ends("system.stage", "failed:restarted");
  expect([of("restore").length, of("widget").at(-1), of("toast").at(-1)]).toEqual([1, [], "演示已结束，所有设置已恢复原样"]);
});
test("停用以前先还原", async () => {
  const { app, of, run } = await start();
  await run("toggle");
  await app.host.send("leave", null as never);
  await app.waitUntil(() => app.host.calls().some((one) => one.name === "tool.left"));
  expect(of("restore")).toHaveLength(1);
});
test("画笔：再按一次收起来，还能再打开；按另一条换过去；用户按 Esc 收的，再按是打开", async () => {
  const { of, run, ends } = await start();
  for (const command of ["draw", "draw", "draw", "zoom"]) await run(command);
  expect([of("open"), of("close")]).toEqual([["overlay.draw", "overlay.draw", "screen.zoom"], ["overlay.draw", "overlay.draw"]]);
  await ends("screen.zoom", "failed:closed");
  expect(of("toast")).toEqual([]);
  await run("zoom");
  expect(of("open")).toHaveLength(4);
});
test("窗口：现在开的和演示时开的分开；选了勿扰才去查快捷指令，没设好就教怎么设", async () => {
  const { app, of, run } = await start();
  await run("setup");
  await app.waitFor("开始演示模式");
  expect(of("ready")).toEqual([]);
  await app.press("label:按键显示");
  await app.waitUntil(() => of("open").length === 1);
  await app.press("label:演示时按键显示");
  await app.press("label:演示时打开勿扰");
  expect(of("set")).toEqual([{ id: "withKeys", value: true }, { id: "focus", value: true }]);
  await app.host.send("settings", { ...FIRST, focus: true } as never);
  await app.waitUntil(() => of("ready").length > 0 && app.shows("重新检查"));
});
