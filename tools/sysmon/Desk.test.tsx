import { expect, open, test } from "nsh/test";

const G = 1024 ** 3;
const sample = { cpu: 42, cores: [80, 4], gpu: null, memory: { used: 8 * G, all: 16 * G, compressed: G, swap: 0, pressure: 1 }, read: 0, write: 0, down: 2_000_000, up: 0, free: 5e11, size: 1e12, fans: [] };
async function desk(end: (force: boolean) => unknown = () => true) {
  const written: string[] = [];
  let looked = 0;
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.toast": null, "widget.set": null, "settings.all": { cpu: 0, memory: false, minutes: 5 },
    "db.run": async (steps: unknown) => (steps as unknown[]).map(() => []), "program.start": 1,
    "program.write": async (data: unknown) => (written.push((data as { text: string }).text.trim()), true),
    "program.run": async (data: unknown) => {
      const { args } = data as { args: string[] };
      if (args[0] === "end") return { code: 0, out: JSON.stringify(end(args.includes("force"))), err: "" };
      looked++;
      return { code: 0, out: JSON.stringify([["甲", 10, 3 * G, true], ["乙", 90, G, false]].map(([name, cpu, memory, mine], i) => ({ pid: i, started: "1", cpu, memory, mine, name, app: "", icon: "" }))), err: "" };
    },
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1080, height: 780, host: { handlers } } as never);
  await app.host.send("run", { command: "desk", input: null });
  await app.host.send("program.line", { id: 1, line: JSON.stringify(sample) });
  await app.waitFor("label:处理器 42%");
  return { app, written, looked: () => looked };
}

test("开着时每秒取一次，关了窗口就回到十秒一次，也不再看程序列表", async () => {
  const { app, written, looked } = await desk();
  expect(written.at(-1)).toBe('{"every":1}');
  await app.window("desk-desk").pressClose();
  await app.wait(100);
  expect(written.at(-1)).toBe('{"every":10}');
  const before = looked();
  await app.wait(3500);
  expect(looked()).toBe(before);
});
test("结束程序：先问，不肯退再问要不要强制；别人的程序没有按钮", async () => {
  const tried: boolean[] = [];
  const { app } = await desk((force) => (tried.push(force), force));
  await app.waitFor("label:结束 甲");
  expect(app.shows("label:结束 乙")).toBe(false);
  await app.press("label:结束 甲");
  expect(tried).toEqual([]);
  await app.press("role:button[结束]");
  expect(tried).toEqual([false]);
  await app.press("role:button[强制结束]");
  expect(tried).toEqual([false, true]);
  expect(app.shows("最占资源的程序")).toBe(true);
});
