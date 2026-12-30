import { expect, open, test } from "nsh/test";

const stage = async (settings: object = {}) => {
  const [wrote, posted, said]: [any[], [string, any][], string[]] = [[], [], []];
  let starts = 0;
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", host: { handlers: {
    "tool.ready": null, "tool.alive": null, "tool.problem": null, "ui.set": null, "activity.watch": null, "db.run": (steps: any) => steps.map(() => []),
    "settings.all": { on: true, wait: "0.6", ...settings }, "program.start": () => ++starts,
    "program.write": (data: any) => { wrote.push(JSON.parse(data.text)); return true; },
    "ui.toast": (data: any) => { said.push(data.text); return null; },
    "activity.press": (data: any) => { posted.push(["press", data]); return null; },
    "activity.button": (data: any) => { posted.push(["button", data]); return null; },
  } as never } } as never);
  await app.wait(60);
  const send = async (name: string, data: unknown) => { await app.host.send(name, data as never); await app.wait(40); };
  return { wrote, posted, said, send, starts: () => starts, run: () => send("run", { command: "open", input: null }), says: (line: object, id = 1) => send("program.line", { id, line: JSON.stringify(line) }) };
};
const song = { tool: "m", name: "正在播放", id: "song", title: "歌", quiet: true, buttons: [{ id: "next", title: "下一首" }] };

test("没有事就不开程序，快捷键按了说一声；有事才开，停多久一起给它", async () => {
  const one = await stage();
  await one.run();
  expect([one.starts(), one.said]).toEqual([0, ["现在没有正在忙的事"]]);
  await one.send("activities", [song]);
  expect([one.starts(), one.wrote.at(-1)]).toEqual([1, { items: [song], wait: "0.6" }]);
  await one.run();
  expect(one.wrote.at(-1)).toEqual({ toggle: true });
});
test("点一行打开它，按按钮交回给原来的工具；已经没了的不管", async () => {
  const one = await stage();
  await one.send("activities", [song]);
  await one.says({ of: "m", id: "song" });
  await one.says({ of: "m", id: "song", button: "next" });
  await one.says({ of: "m", id: "gone", button: "next" });
  expect(one.posted).toEqual([["press", { of: "m", id: "song" }], ["button", { of: "m", id: "song", button: "next" }]]);
});
test("程序意外退出，重新开的那个也拿到现在的事和设置", async () => {
  const one = await stage();
  await one.send("activities", [song]);
  one.wrote.length = 0;
  await one.send("program.end", { id: 1, code: 1, err: "" });
  expect([one.starts(), one.wrote]).toEqual([2, [{ items: [song], wait: "0.6" }]]);
});
