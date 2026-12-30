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

test("改了按住几秒、怎么叫出来，马上告诉本地程序", async () => {
  const { app, wrote } = await shown({ hold: 1, way: "hold" });
  expect(wrote[0]).toEqual({ hold: 1, way: "hold", pins: {} });
  await app.host.send("settings", { hold: 0, way: "double" } as never);
  await app.wait(40);
  expect(wrote.at(-1)).toEqual({ hold: 0, way: "double", pins: {} });
});
