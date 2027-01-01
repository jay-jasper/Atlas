import { expect, open, test } from "nsh/test";

/** 假的 Atlas：记下现在拿着几份“别睡”，电量由测试说。 */
async function shown(settings: object = {}) {
  const did: Record<string, any[]> = {};
  const note = (name: string) => (data: unknown) => { (did[name] ??= []).push(data); return null; };
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.toast", "ui.key", "widget.set", "menuBar.set", "menuBar.menu"].map((name) => [name, note(name)]));
  const [held, power]: [Map<string, any>, string[]] = [new Map(), []];
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 800, height: 440, host: { handlers: {
    ...quiet, "settings.all": settings, "db.run": (steps: unknown) => (steps as unknown[]).map(() => []),
    "system.awake": (data: any) => { held.set(data.job, data); return true; },
    "system.onBattery": (data: any) => { power.push(data.job); return true; },
    "system.battery": { percent: 80, plugged: true, charging: false },
    "job.stop": ({ id }: any) => { held.delete(id); return true; },
  } as never } } as never);
  await app.host.send("look", { chinese: true, bar: true } as never);
  await app.wait(80);
  const say = async (id: string, what: object) => { await app.host.send("job", { id, what } as never); await app.wait(40); };
  /** 能力程序答应了。 */
  const hold = async () => { for (const id of [...held.keys()]) await say(id, { say: true }); await app.wait(40); };
  const run = async (command: string, text?: string) => { await app.host.send("run", { command, input: text === undefined ? null : { text } } as never); await app.wait(40); await hold(); };
  const battery = (now: object) => say(power.at(-1)!, { say: now });
  const change = async (next: object) => { await app.host.send("settings", next as never); await app.wait(40); await hold(); };
  const scroll = async (...steps: number[]) => { await Promise.all(steps.map((one) => app.host.send("barScroll", { steps: one } as never))); await app.wait(120); };
  return { held, did, run, battery, change, say, scroll, last: (name: string) => did[name]?.at(-1) };
}
const ON = { icon: "assets/bar-on.svg" };

test("开关：点一下开，再点一下停；自动化叫好几次也不会关掉；拔电源就停", async () => {
  const { held, run, battery, last } = await shown({ screen: true, battery: 20 });
  expect(last("menuBar.set").parts).toBe(undefined);
  await run("toggle");
  expect([...held.values()].map((one) => one.screen)).toEqual([true]);
  expect(last("menuBar.set").parts[0]).toEqual(ON);
  await run("toggle");
  expect([held.size, last("menuBar.set").parts]).toEqual([0, undefined]);
  await run("plugged");
  const [first] = held.keys();
  await run("plugged");
  expect([...held.keys()]).toEqual([first!]);
  await battery({ percent: 79, plugged: false, charging: false });
  expect(held.size).toBe(0);
  expect(last("ui.toast").text.includes("电源")).toBe(true);
  expect(last("menuBar.set").parts).toBe(undefined);
});
test("用户定好的不会被自动化换掉；改设置马上生效；电量低就停；能力程序不行了要说", async () => {
  const { held, run, battery, change, say, last } = await shown({ screen: true, battery: 20 });
  await run("toggle", "60");
  const [first] = held.keys();
  await run("plugged");
  expect([...held.keys()]).toEqual([first!]);
  await change({ screen: false, battery: 30 });
  expect([...held.values()].map((one) => one.screen)).toEqual([false]);
  await battery({ percent: 29, plugged: false, charging: false });
  expect(held.size).toBe(0);
  await run("toggle");
  const [next] = held.keys();
  await say(next!, { ended: "failed:restarted" });
  expect(last("menuBar.set").parts).toBe(undefined);
});
test("滚轮加减时间，不重新拿“保持唤醒”；没定时间的、没开着的滚了没用", async () => {
  const { held, run, scroll, last } = await shown({ screen: true, battery: 20 });
  await scroll(3);
  expect([held.size, last("menuBar.set").parts]).toEqual([0, undefined]);
  await run("toggle", "60");
  const [first] = held.keys();
  const [, ring, text] = last("menuBar.set").parts;
  expect([ring.ring > 0.99, text.text]).toEqual([true, "1 时 0 分"]);
  await scroll(1, 1);
  expect([last("menuBar.set").parts[2].text, [...held.keys()]]).toEqual(["1 时 10 分", [first!]]);
  await scroll(-100);
  expect([last("menuBar.set").parts[2].text, held.size]).toEqual(["5 分", 1]);
  await run("toggle", "0");
  await scroll(2);
  expect(last("menuBar.set").parts.length).toBe(1);
});
