import { expect, open, test } from "nsh/test";

const FIRST = { on: false, caps: true, tap: "caps", hold: "hyper" };
async function start(settings: object = {}, kept: Record<string, unknown> = {}) {
  const said: [string, any][] = [];
  const box = new Map(Object.entries(kept).map(([name, value]) => [name, JSON.stringify(value)]));
  let count = 0;
  let fn = false;
  const handlers = {
    "tool.ready": null, "tool.problem": null, "ui.set": null, "ui.window": null, "ui.toast": async (data: any) => (said.push(["toast", data.text]), null), "settings.all": { ...FIRST, ...settings }, "commands.hotkeyList": [],
    "settings.set": async (data: unknown) => (said.push(["set", data]), null),
    "program.start": async (data: any) => (said.push(["start", data.name]), ++count),
    "program.write": async (data: any) => (said.push(["write", JSON.parse(data.text)]), true),
    "program.stop": async (data: any) => (said.push(["stop", data.id]), null),
    "program.run": async ({ name, args }: any) => {
      said.push(["run", `${name} ${args[0]}`]);
      if (args[0] === "toggle") fn = !fn;
      return { code: 0, err: "", out: JSON.stringify(name === "fnkey" ? fn : [{ id: "a.notes", name: "备忘录", icon: "" }]) };
    },
    "db.run": (steps: any) => steps.map(({ sql, params = [] }: any) => {
      if (sql.startsWith("INSERT")) box.set(params[0], params[1]);
      return sql.startsWith("SELECT") && box.has(params[0]) ? [{ value: box.get(params[0]) }] : [];
    }),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1060, height: 740, host: { handlers } } as never);
  await app.wait(80);
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  const run = async (command: string) => { await app.host.send("run", { command, input: null }); await app.wait(60); };
  const change = async (next: object) => { await app.host.send("settings", { ...FIRST, ...settings, ...next } as never); await app.wait(60); };
  return { app, of, run, change, kept: (name: string) => JSON.parse(box.get(name) ?? "null") };
}
const SWAP = { app: "", from: { key: 40, flags: 1 << 20 }, to: { key: 40, flags: 1 << 18 } };

test("只换 F1、F2 的人：不运行按键映射，跑一下就走", async () => {
  const { of, run } = await start();
  await run("fn");
  await run("fn");
  expect([of("start"), of("run")]).toEqual([[], ["fnkey toggle", "fnkey toggle"]]);
  expect(of("toast").map((text: string) => text.slice(0, 9))).toEqual(["F1、F2 现在是", "F1、F2 现在调"]);
});
test("打开映射才运行，带上记着的；关了就停；⌃⌥⌘⎋ 停用以后开关也关掉", async () => {
  const { app, of, change } = await start({}, { apps: { 40: "a.notes" }, swaps: [SWAP] });
  expect(of("start")).toEqual([]);
  await change({ on: true });
  expect(of("write").at(-1)).toEqual({ on: true, caps: true, tap: "caps", hold: "hyper", apps: { 40: "a.notes" }, swaps: [SWAP] });
  await app.host.send("program.line", { id: 1, line: '{"stopped":true}' } as never);
  await app.waitUntil(() => of("set").length === 1);
  expect(of("set")).toEqual([{ id: "on", value: false }]);
  await change({});
  expect(of("stop")).toEqual([1]);
});
test("窗口：点键才有得选；加一条换快捷键，写错了不加；去掉一条", async () => {
  const { app, of, run, kept } = await start({}, { swaps: [SWAP] });
  await run("setup");
  await app.waitFor("id:board");
  expect(app.shows("按住大写锁定，再按")).toBe(false);
  await app.press("label:K");
  await app.waitFor("按住大写锁定，再按");
  await app.type("label:按", "cmd+l");
  await app.type("label:当作", "随便");
  await app.press("label:加上");
  await app.wait(60);
  expect([kept("swaps"), of("toast").length]).toEqual([[SWAP], 1]);
  await app.clear("label:当作");
  await app.type("label:当作", "⌃l");
  await app.press("label:加上");
  await app.waitUntil(() => kept("swaps").length === 2);
  expect(kept("swaps")[1]).toEqual({ app: "", from: { key: 37, flags: 1 << 20 }, to: { key: 37, flags: 1 << 18 } });
  await app.press("label:去掉 ⌘K，所有应用");
  await app.waitUntil(() => kept("swaps").length === 1);
  await app.press("role:radio[F1 到 F12]");
  await app.waitUntil(() => of("run").includes("fnkey toggle"));
});
