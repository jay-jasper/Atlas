import { expect, open, test } from "nsh/test";
import { move, place, spread, where } from "./together";

/** 假的 Atlas：记下对本地程序说过的话。 */
async function shown(settings: object = {}, platform = "macos") {
  const wrote: any[] = [];
  const did: Record<string, any[]> = {};
  const note = (name: string) => (data: unknown) => { (did[name] ??= []).push(data); return null; };
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.toast", "ui.key", "widget.set", "menuBar.set", "menuBar.menu"].map((name) => [name, note(name)]));
  const app = await open("./App.tsx", { platform, locale: "zh-CN", width: 800, height: 440, host: { handlers: {
    ...quiet, "settings.all": settings, "db.run": (steps: unknown) => (steps as unknown[]).map(() => []), "program.start": 1, "program.run": { code: 0, out: "[]", err: "" },
    "program.write": (data: unknown) => { wrote.push(JSON.parse((data as { text: string }).text)); return true; },
  } as never } } as never);
  await app.host.send("look", { chinese: true, bar: true } as never);
  await app.wait(80);
  const run = async (command: string, text?: string) => { await app.host.send("run", { command, input: text === undefined ? null : { text } } as never); await app.wait(40); };
  const says = async (line: object) => { await app.host.send("program.line", { id: 1, line: JSON.stringify(line) } as never); await app.wait(40); };
  return { app, wrote, did, run, says, last: (name: string) => did[name]?.at(-1) };
}

test("亮一点、暗一点和三个开关都告诉本地程序，默认全关", async () => {
  const { app, wrote, run } = await shown();
  expect(wrote[0]).toEqual({ chosen: {}, keys: false, volume: false, follow: false, apart: [] });
  await run("brighter");
  expect(wrote.at(-1)).toEqual({ nudge: true });
  await run("dimmer");
  expect(wrote.at(-1)).toEqual({ nudge: false });
  await app.host.send("settings", { follow: true, volume: true } as never);
  await app.wait(40);
  expect(wrote.at(-1)).toEqual({ keys: false, volume: true, follow: true, apart: [] });
});

const near = (a: number[], b: number[]) => a.length === b.length && a.every((x, n) => Math.abs(x - b[n]!) < 0.001);
const part = (key: string, light: number, bottom = 0) => ({ key, light, bottom });
test("一起调：差距不变，每块都到得了两头", () => {
  expect(near([place([0.4, 0.4]), place([0.3, 0.7]), place([1, 1]), place([0, 0])], [0.4, 0.5, 1, 0])).toBe(true);
  expect(near(spread([0.3, 0.7], place([0.3, 0.7])), [0.3, 0.7])).toBe(true);
  const [a, b] = spread([0.3, 0.7], 0.6) as [number, number];
  expect(near([b - a], [0.4]) && a > 0.3).toBe(true);
  expect([spread([0.3, 0.7, 0.5], 1), spread([0.3, 0.7, 0.5], 0)].map((all) => near(all, [all[0]!, all[0]!, all[0]!]))).toEqual([true, true]);
  expect(near(spread([0.2, 0.9], 1), [1, 1]) && near(spread([0.2, 0.9], 0), [0, 0])).toBe(true);
});
test("推到头再拉回来，差距还在；单独调过就从现在重新算", () => {
  const start = [part("a", 0.3, 0.0625), part("b", 0.7)];
  const down = move(null, start, 0);
  expect(down.out).toEqual({ a: 0.0625, b: 0 });
  const bottom = [part("a", 0.0625, 0.0625), part("b", 0)];
  expect(where(down, bottom)).toBe(0);
  const back = move(down, bottom, 0.5);
  expect(near([back.out.a!, back.out.b!], [0.3, 0.7])).toBe(true);
  const changed = [part("a", 0.5, 0.0625), part("b", 0)];
  expect(near([move(down, changed, where(down, changed)).out.a!], [0.5])).toBe(true);
  expect(near([where(down, [part("a", 0.0625)])], [0.0625])).toBe(true);
});
const three = [
  { key: "a", name: "内建", inside: true, how: "system", values: { light: 0.5, dark: 0 }, bottom: 0.0625, low: 0.1125 },
  { key: "b", name: "外接", inside: false, how: "channel", values: { light: 0.5, dark: 0, contrast: 0.7 }, bottom: 0, low: 0.005 },
  { key: "c", name: "旧的", inside: false, how: "soft", values: { light: 1 }, bottom: 0, low: 0.005 },
];
test("排除的不在一起调里，也告诉本地程序别让它跟", async () => {
  const { app, wrote, run, says } = await shown();
  await run("show");
  await says({ displays: three });
  await app.press("role:checkbox[旧的 一起调]");
  await app.wait(60);
  expect(wrote.at(-1).apart).toEqual(["c"]);
  await app.press("role:checkbox[外接 一起调]");
  await app.wait(60);
  // 只剩一块，就没有“一起”了
  expect(app.count("label:几块屏一起调亮度")).toBe(0);
});
test("到底了才有再压暗，恢复交给本地程序", async () => {
  const { app, wrote, run, says } = await shown();
  await run("show");
  await says({ displays: three });
  expect(app.count("label:外接 再压暗")).toBe(0);
  await says({ displays: three.map((d) => (d.key === "b" ? { ...d, values: { ...d.values, light: 0, dark: 0.5 } } : d)) });
  expect(app.count("label:外接 再压暗")).toBe(1);
  await app.press("role:button[恢复亮度]");
  await app.wait(40);
  expect(wrote.at(-1)).toEqual({ restore: true });
});
test("Windows 的设置页没有亮度键，那边收不到", async () => {
  const { app } = await shown({ volume: true }, "windows");
  await app.host.send("configure", null as never);
  await app.wait(80);
  expect(["音量键调显示器的音量", "外接屏跟着内建屏变亮变暗", "亮度键调鼠标所在的那块屏"].map((name) => app.count(`role:switch[${name}]`))).toEqual([1, 1, 0]);
});
