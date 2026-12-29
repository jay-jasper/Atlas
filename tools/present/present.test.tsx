import { expect, open, test } from "nsh/test";

const FIRST = { awake: true, icons: true, focus: false, withKeys: false, withHalo: false, withSpot: false, which: "combo", place: "bottom", color: "yellow", size: "24", ripple: true };
async function start(settings: object = {}, kept: Record<string, unknown> = {}) {
  const said: [string, any][] = [];
  const box = new Map(Object.entries(kept).map(([name, value]) => [name, JSON.stringify(value)]));
  const names: string[] = [];
  const handlers = {
    "tool.ready": null, "tool.problem": null, "tool.left": null, "ui.set": null, "ui.window": null, "ui.close": null, "activity.set": null, "settings.all": { ...FIRST, ...settings }, "commands.hotkeyList": [],
    "ui.toast": async (data: any) => (said.push(["toast", data.text]), null),
    "widget.set": async (data: any) => (said.push(["widget", data.rows.map((r: any) => r.id)]), null),
    "settings.set": async (data: unknown) => (said.push(["set", data]), null),
    "program.start": async (data: any) => (said.push(["start", data.name]), names.push(data.name)),
    "program.write": async (data: any) => (said.push(["write", [names[data.id - 1], JSON.parse(data.text)]]), true),
    "program.stop": async (data: any) => (said.push(["stop", names[data.id - 1]]), null),
    "program.run": async ({ args }: any) => (said.push(["run", args[0]]), { code: 0, err: "", out: JSON.stringify(args[0] === "focus" ? { on: true, off: false } : []) }),
    "db.run": (steps: any) => steps.map(({ sql, params = [] }: any) => {
      if (sql.startsWith("INSERT")) box.set(params[0], params[1]);
      return sql.startsWith("SELECT") && box.has(params[0]) ? [{ value: box.get(params[0]) }] : [];
    }),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1060, height: 740, host: { handlers } } as never);
  await app.wait(80);
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  const run = async (command: string) => { await app.host.send("run", { command, input: null }); await app.wait(80); };
  /** 最近一次叫这个名字的程序说了一句，然后退了。 */
  const ends = async (name: string, line?: object) => {
    const id = names.lastIndexOf(name) + 1;
    if (line) await app.host.send("program.line", { id, line: JSON.stringify(line) } as never);
    await app.host.send("program.end", { id, code: line ? 0 : 9, err: "" } as never);
    await app.wait(80);
  };
  return { app, of, run, ends, changed: () => box.get("changed") };
}

test("只用按键显示：只运行它自己，不碰桌面图标和勿扰", async () => {
  const { of, run, changed } = await start();
  await run("keys");
  expect([of("start"), of("run"), of("write"), changed()]).toEqual([["keyshow"], [], [["keyshow", { all: false, place: "bottom" }]], undefined]);
  await run("keys");
  expect([of("stop"), of("toast").at(-1), of("widget").at(-1)]).toEqual([["keyshow"], "按键显示关了", []]);
});
test("光圈和聚光灯共用一个程序，都关了才停", async () => {
  const { of, run } = await start();
  for (const command of ["halo", "spot", "halo"]) await run(command);
  expect([of("start"), of("stop"), of("write").at(-1)[1]]).toEqual([["cursorhl"], [], { halo: false, spot: true, ripple: true, size: 24, color: "yellow" }]);
  await run("spot");
  expect(of("stop")).toEqual(["cursorhl"]);
});
test("演示模式：一起打开选好的；结束时关掉它打开的，本来开着的留着；还能再开始", async () => {
  const { of, run, ends, changed } = await start({ withKeys: true, withHalo: true });
  await run("halo");
  await run("toggle");
  expect(of("start")).toEqual(["cursorhl", "present", "keyshow"]);
  expect([of("write").find(([name]: any) => name === "present")[1], changed(), of("widget").at(-1)]).toEqual([{ on: true, awake: true, icons: true, focus: false }, "true", ["stop", "keys", "halo"]]);
  await run("spot");
  await run("toggle");
  expect([of("stop"), of("write").at(-1)]).toEqual([["keyshow"], ["present", { on: false }]]);
  await ends("present", { ended: [] });
  expect([changed(), of("run"), of("widget").at(-1), of("toast").at(-1)]).toEqual(["false", [], ["halo"], "演示结束，都恢复原样了"]);
  expect(of("start").filter((name: string) => name === "present")).toHaveLength(1);
  await run("toggle");
  expect(of("start").filter((name: string) => name === "present")).toHaveLength(2);
});
test("没选要改系统的，就不运行那个程序", async () => {
  const { of, run } = await start({ awake: false, icons: false, withSpot: true });
  await run("toggle");
  await run("toggle");
  expect([of("start"), of("stop")]).toEqual([["cursorhl"], ["cursorhl"]]);
});
test("程序自己断了，照记下的还原；上次没来得及还原的，启动时还原", async () => {
  const one = await start();
  await one.run("toggle");
  await one.ends("present");
  expect([one.of("run"), one.changed(), one.of("widget").at(-1)]).toEqual([["recover"], "false", []]);
  const two = await start({}, { changed: true });
  expect([two.of("run"), two.changed()]).toEqual([["recover"], "false"]);
});
test("停用以前先还原", async () => {
  const { app, of, run, ends } = await start();
  await run("toggle");
  await app.host.send("leave", null as never);
  await app.waitUntil(() => of("write").some(([, m]: any) => m.on === false));
  await ends("present", { ended: [] });
  expect(of("run")).toEqual([]);
});
test("画笔：再按一次收起来，还能再打开；按另一条换过去", async () => {
  const { of, run } = await start();
  for (const command of ["draw", "draw", "draw", "zoom"]) await run(command);
  expect([of("start").length, of("stop").length]).toEqual([3, 2]);
});
test("窗口：现在开的和演示时开的分开；选了勿扰才去查快捷指令，没设好就教怎么设", async () => {
  const { app, of, run } = await start();
  await run("setup");
  await app.waitFor("开始演示模式");
  expect(of("run")).toEqual([]);
  await app.press("label:按键显示");
  await app.waitUntil(() => of("start").length === 1);
  await app.press("label:演示时按键显示");
  await app.press("label:演示时打开勿扰");
  expect(of("set")).toEqual([{ id: "withKeys", value: true }, { id: "focus", value: true }]);
  await app.host.send("settings", { ...FIRST, focus: true } as never);
  await app.waitUntil(() => of("run").includes("focus") && app.shows("再查一次"));
});
