import { expect, open, test } from "nsh/test";

const stage = async (settings: object = {}) => {
  const [told, posted, said, stopped]: [any[], [string, any][], string[], string[]] = [[], [], [], []];
  const opened: { job: string; now: any }[] = [];
  let toggles = 0;
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", host: { handlers: {
    "tool.ready": null, "tool.alive": null, "tool.problem": null, "ui.set": null, "activity.watch": null, "db.run": (steps: any) => steps.map(() => []),
    "settings.all": { on: true, wait: "0.6", ...settings },
    "island.open": (data: any) => { opened.push(data); return null; },
    "island.toggle": () => { toggles++; return true; },
    "job.tell": (data: any) => { told.push(data); return true; },
    "job.stop": (data: any) => { stopped.push(data.id); return null; },
    "ui.toast": (data: any) => { said.push(data.text); return null; },
    "activity.press": (data: any) => { posted.push(["press", data]); return null; },
    "activity.button": (data: any) => { posted.push(["button", data]); return null; },
  } as never } } as never);
  await app.wait(60);
  const send = async (name: string, data: unknown) => { await app.host.send(name, data as never); await app.wait(40); };
  return { opened, told, posted, said, stopped, toggles: () => toggles, send, run: (command = "open") => send("run", { command, input: null }), says: (what: object) => send("job", { id: opened.at(-1)!.job, what }) };
};
const song = { tool: "m", name: "正在播放", id: "song", title: "歌", quiet: true, buttons: [{ id: "next", title: "下一首" }] };
const shown = { id: "m song", title: "歌", label: "正在播放", quiet: true, buttons: song.buttons };

test("没有事就不开，快捷键按了说一声；有事才开，停多久一起给", async () => {
  const one = await stage();
  await one.run();
  expect([one.opened.length, one.said]).toEqual([0, ["当前没有进行中的活动"]]);
  await one.send("activities", [song]);
  expect(one.opened.map((each) => each.now)).toEqual([{ items: [shown], wait: 0.6 }]);
  await one.run();
  expect([one.opened.length, one.toggles()]).toEqual([1, 1]);
});
test("变了就换内容，Atlas 替它记着；没事了就关掉，再有事重新开", async () => {
  const one = await stage({ wait: "click" });
  await one.send("activities", [song]);
  await one.send("activities", [{ ...song, title: "另一首" }]);
  expect(one.told).toEqual([{ id: one.opened[0]!.job, keep: true, data: { items: [{ ...shown, title: "另一首" }], wait: null } }]);
  await one.send("activities", []);
  expect(one.stopped).toEqual([one.opened[0]!.job]);
  await one.send("activities", [song]);
  expect(one.opened.length).toBe(2);
});
test("点一行打开它，按按钮交回给原来的工具；已经没了的不管", async () => {
  const one = await stage();
  await one.send("activities", [song]);
  await one.says({ say: { id: "m song" } });
  await one.says({ say: { id: "m song", button: "next" } });
  await one.says({ say: { id: "m gone", button: "next" } });
  expect(one.posted).toEqual([["press", { of: "m", id: "song" }], ["button", { of: "m", id: "song", button: "next" }]]);
});
test("断了接不上时，下次有变化再开", async () => {
  const one = await stage();
  await one.send("activities", [song]);
  await one.says({ ended: "failed:restarted" });
  await one.send("activities", [song]);
  expect(one.opened.length).toBe(2);
});
test("关着就不出现", async () => {
  const one = await stage({ on: false });
  await one.send("activities", [song]);
  await one.run();
  expect([one.opened.length, one.said]).toEqual([0, ["刘海岛已关闭"]]);
});
