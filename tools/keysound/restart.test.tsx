import { expect, open, test } from "nsh/test";

test("程序意外退出、重新启动以后，设置再说一遍", async () => {
  const wrote: { id: number; text: string }[] = [];
  let id = 0;
  const handlers = {
    "tool.ready": null, "settings.all": {}, "commands.hotkeyList": [], "ui.toast": null, "db.run": async (steps: unknown[]) => steps.map(() => []),
    "program.start": async () => ++id,
    "program.write": async (sent: { id: number; text: string }) => { wrote.push(sent); return true; },
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 400, height: 300, host: { handlers } } as never);
  await app.wait(200);
  await app.host.send("program.end", { id: 1, code: 1, out: "", err: "" } as never);
  await app.wait(200);
  expect(wrote.map((one) => [one.id, JSON.parse(one.text).pack])).toEqual([[1, "mxbrown"], [2, "mxbrown"]]);
});
