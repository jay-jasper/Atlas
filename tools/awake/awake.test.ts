import { expect, open, test } from "nsh/test";

/** 假的 Atlas：记下对本地程序说过的话。 */
async function shown(settings: object = {}) {
  const wrote: any[] = [];
  const did: Record<string, any[]> = {};
  const note = (name: string) => (data: unknown) => { (did[name] ??= []).push(data); return null; };
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.toast", "ui.key", "widget.set", "menuBar.set", "menuBar.menu"].map((name) => [name, note(name)]));
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 800, height: 440, host: { handlers: {
    ...quiet, "settings.all": settings, "db.run": (steps: unknown) => (steps as unknown[]).map(() => []), "program.start": 1, "program.run": { code: 0, out: "[]", err: "" },
    "program.write": (data: unknown) => { wrote.push(JSON.parse((data as { text: string }).text)); return true; },
  } as never } } as never);
  await app.host.send("look", { chinese: true, bar: true } as never);
  await app.wait(80);
  const run = async (command: string, text?: string) => { await app.host.send("run", { command, input: text === undefined ? null : { text } } as never); await app.wait(40); };
  const says = async (line: object) => { await app.host.send("program.line", { id: 1, line: JSON.stringify(line) } as never); await app.wait(40); };
  return { app, wrote, did, run, says, last: (name: string) => did[name]?.at(-1) };
}

test("开关：点一下开，再点一下停；自动化叫好几次也不会关掉", async () => {
  const { wrote, run, says, last } = await shown({ screen: true, battery: 20 });
  expect(last("menuBar.set").parts).toBe(undefined);
  await run("toggle");
  expect([wrote.at(-1).on, wrote.at(-1).until]).toEqual([true, undefined]);
  await says({ on: true });
  expect(last("menuBar.set").parts[0]).toEqual({ icon: "assets/bar-on.svg" });
  await run("toggle");
  expect(wrote.at(-1)).toEqual({ on: false });
  await says({ on: false, why: "asked" });
  expect(last("menuBar.set").parts).toBe(undefined);
  await run("plugged");
  expect([wrote.at(-1).on, wrote.at(-1).plugged]).toEqual([true, true]);
  const before = wrote.length;
  await run("plugged");
  expect(wrote.length).toBe(before);
  await says({ on: false, why: "unplugged" });
  expect(last("ui.toast").text.includes("电源")).toBe(true);
  expect(last("menuBar.set").parts).toBe(undefined);
});
test("开着时选了别的时长就换；用户定好的不会被自动化换掉；改设置马上生效", async () => {
  const { app, wrote, run, says } = await shown({ screen: true, battery: 20 });
  await run("toggle", "60");
  expect(Math.round((wrote.at(-1).until - Date.now()) / 60_000)).toBe(60);
  await says({ on: true });
  const before = wrote.length;
  await run("plugged");
  expect(wrote.length).toBe(before);
  await app.host.send("settings", { screen: false, battery: 30 } as never);
  await app.wait(40);
  expect(wrote.at(-1)).toEqual({ screen: false, least: 30 });
  await run("plugged", "now");
  expect(wrote.at(-1).plugged).toBe(true);
});
