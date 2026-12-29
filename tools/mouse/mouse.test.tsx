import { expect, open, test } from "nsh/test";

const FIRST = { on: false, middle: "none", front: "forward", rear: "back", linear: false, skip: [], wheel: false, smooth: true, speed: "60", wheelSkip: [] };
async function start(settings: object = {}) {
  const said: [string, any][] = [];
  const kept = new Map<string, string>();
  let count = 0;
  const handlers = {
    "tool.ready": null, "tool.problem": null, "ui.set": null, "ui.window": null, "ui.toast": null, "settings.all": { ...FIRST, ...settings }, "settings.apps": [], "commands.hotkeyList": [],
    "settings.set": async (data: unknown) => (said.push(["set", data]), null),
    "program.start": async (data: any) => (said.push(["start", data.name]), ++count),
    "program.write": async (data: any) => (said.push(["write", JSON.parse(data.text)]), true),
    "program.stop": async (data: any) => (said.push(["stop", data.id]), null),
    "program.run": async () => ({ code: 0, err: "", out: JSON.stringify([{ key: "1:2", name: "办公室的鼠标" }]) }),
    "db.run": (steps: any) => steps.map(({ sql, params = [] }: any) => {
      if (sql.startsWith("INSERT")) kept.set(params[0], params[1]);
      return sql.startsWith("SELECT") && kept.has(params[0]) ? [{ value: kept.get(params[0]) }] : [];
    }),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1000, height: 700, host: { handlers } } as never);
  await app.wait(80);
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  const change = async (next: object) => { await app.host.send("settings", { ...FIRST, ...settings, ...next } as never); await app.wait(60); };
  return { app, of, change };
}

test("刚装好两样都关着，不运行程序；开一样只管一样，两样共用一个程序，都关了就停", async () => {
  const { of, change } = await start();
  expect(of("start")).toEqual([]);
  await change({ wheel: true });
  expect(of("write").at(-1)).toEqual({ buttons: null, wheel: { smooth: true, speed: 60, natural: {}, skip: [] } });
  await change({ wheel: true, on: true, linear: true });
  expect(of("start")).toEqual(["mouse"]);
  expect(of("write").at(-1).buttons).toEqual({ map: { "2": "none", "3": "back", "4": "forward" }, linear: true, skip: [] });
  await change({ on: true });
  expect([of("write").at(-1).wheel, of("stop")]).toEqual([null, []]);
  await change({});
  expect(of("stop")).toEqual([1]);
});
test("程序意外重启以后，再说一遍设置", async () => {
  const { app, of } = await start({ on: true });
  const before = of("write").length;
  await app.host.send("program.end", { id: 1, code: 9, err: "" } as never);
  await app.waitUntil(() => of("start").length === 2);
  await app.host.send("program.line", { id: 2, line: '{"ready":true}' } as never);
  await app.waitUntil(() => of("write").length > before);
  expect(of("write").at(-1).buttons.map["3"]).toBe("back");
});
test("两条命令各换各的", async () => {
  const { app, of } = await start({ wheel: true });
  for (const command of ["toggle", "scroll"]) await app.host.send("run", { command, input: null });
  await app.waitUntil(() => of("set").length === 2);
  expect(of("set")).toEqual([{ id: "on", value: true }, { id: "wheel", value: false }]);
});
test("窗口：开关、远近都存；没选过方向的鼠标跟着系统", async () => {
  const { app, of } = await start();
  await app.host.send("run", { command: "setup", input: null });
  await app.waitFor("办公室的鼠标 的方向");
  await app.press("role:switch[平滑滚动]");
  await app.press("role:radio[远]");
  expect(of("set")).toEqual([{ id: "wheel", value: true }, { id: "speed", value: "100" }]);
});
