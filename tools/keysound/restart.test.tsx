import { expect, open, test } from "nsh/test";

const start = async (on: boolean) => {
  const wrote: { id: number; text: string }[] = [];
  let id = 0;
  const handlers = {
    "tool.ready": null, "settings.all": {}, "commands.hotkeyList": [], "ui.toast": null, "ui.close": null,
    "db.run": async (steps: { sql: string }[]) => steps.map(({ sql }) => (sql.startsWith("SELECT value") ? [{ value: JSON.stringify({ on }) }] : [])),
    "program.start": async () => ++id,
    "program.write": async (sent: { id: number; text: string }) => { wrote.push(sent); return true; },
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 400, height: 300, host: { handlers } } as never);
  await app.wait(200);
  return { app, wrote, started: () => id };
};

test("程序意外退出、重新启动以后，设置再说一遍", async () => {
  const { app, wrote } = await start(true);
  await app.host.send("program.end", { id: 1, code: 1, out: "", err: "" } as never);
  await app.wait(200);
  expect(wrote.map((one) => [one.id, JSON.parse(one.text).pack])).toEqual([[1, "mxbrown"], [2, "mxbrown"]]);
});

test("关着不开程序，打开才开，再关上时告诉它", async () => {
  const { app, wrote, started } = await start(false);
  expect(started()).toBe(0);
  for (const _ of [1, 2]) {
    await app.host.send("run", { command: "toggle", input: null } as never);
    await app.wait(200);
  }
  expect(started()).toBe(1);
  expect(wrote.map((one) => JSON.parse(one.text).on)).toEqual([true, false]);
});
