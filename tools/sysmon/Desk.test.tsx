import { expect, open, test } from "nsh/test";

const G = 1024 ** 3;
const sample = { cpu: 42, cores: [80, 4], gpu: null, memory: { used: 8 * G, all: 16 * G, compressed: G, swap: 0, pressure: 1 }, read: 0, write: 0, down: 2_000_000, up: 0, free: 5e11, size: 1e12, fans: [], heat: 68, power: null, address: "192.168.1.5", disks: [] };
const one = (pid: number, name: string, cpu: number, memory: number, mine: boolean, app = 0) => ({ pid, started: "1", cpu, memory, mine, name, app });
const list = { programs: [one(1, "甲", 10, 3 * G, true), one(2, "乙", 90, G, false), one(3, "画图", 5, G, true, 3), one(4, "画图助手", 20, G, true, 3)], apps: [{ pid: 3, started: "1", mine: true, name: "画图板", icon: "p" }], icons: {} };
const look = { chinese: true, language: "zh", bar: true };

async function start(command: string | null, end: (args: string[], name: string) => unknown = () => true, more: { settings?: object; sample?: object } = {}) {
  const programs: string[] = [];
  const told: string[] = [];
  const plans: { every: number; list: number; slow: Record<string, number> }[] = [];
  const bars: { parts: { text?: string; alert?: boolean }[]; tip: string }[] = [];
  const saved: { id: string; value: unknown }[] = [];
  let settings: Record<string, unknown> = { bar: "cpu.meter cpu.text heat.text", cpu: 0, memory: false, minutes: 5, heat: 60, heatMinutes: 5, memoryMinutes: 5, free: 0, ...more.settings };
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.toast": null, "ui.card": null, "widget.set": null, "commands.hotkeyList": [], "settings.all": async () => settings,
    "notify.show": async (data: unknown) => void told.push((data as { title: string }).title),
    "menuBar.set": async (data: unknown) => void bars.push(data as never),
    "settings.set": async (data: unknown) => { const { id, value } = data as { id: string; value: unknown }; saved.push({ id, value }); settings = { ...settings, [id]: value }; void app.host.send("settings", settings as never); },
    "db.run": async (steps: unknown) => (steps as unknown[]).map(() => []), "program.start": async (data: unknown) => { const { name } = data as { name: string }; programs.push(name); return name === "sysmon" ? 1 : 2; }, "program.stop": async (data: unknown) => void programs.push(`停 ${(data as { id: number }).id}`),
    "program.write": async (data: unknown) => (plans.push(JSON.parse((data as { text: string }).text)), true),
    "program.run": async (data: unknown) => ({ code: 0, out: JSON.stringify(end((data as { args: string[] }).args, (data as { name: string }).name)), err: "" }),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1080, height: 780, host: { handlers, params: look } } as never);
  const line = (message: unknown) => app.host.send("program.line", { id: 1, line: JSON.stringify(message) });
  await app.host.send("look", look as never);
  await line({ has: ["heat", ...(more.sample ? ["battery"] : [])] });
  await line({ ...sample, ...more.sample });
  if (command) {
    await app.host.send("run", { command, input: null });
    await app.wait(50);
    await line({ ...sample, ...more.sample });
    await line(list);
  }
  return { app, told, programs, line, plans, bars, saved };
}

test("开着大窗口时每秒取一次、三秒列一次程序，关了就慢下来", async () => {
  const { app, plans } = await start("desk");
  await app.waitFor("label:处理器 42%");
  expect([plans.at(-1)!.every, plans.at(-1)!.list]).toEqual([1, 3]);
  await app.window("desk-desk").pressClose();
  await app.wait(100);
  expect(plans.at(-1)).toEqual({ every: 2, slow: { gpu: 60, battery: 60, heat: 5 }, list: 0 });
});
test("一个应用一行，点开看里面的进程；读不到的不出现", async () => {
  const { app } = await start("desk");
  await app.waitFor("label:画图板，2 个进程");
  expect([app.shows("画图助手"), app.shows("整机功率"), app.shows("处理器温度")]).toEqual([false, false, true]);
  await app.press("label:画图板，2 个进程");
  expect(app.shows("画图助手")).toBe(true);
});
test("结束：先问，不肯退再问要不要强制；整个应用走正常退出，别人的没有按钮", async () => {
  const tried: string[][] = [];
  const { app } = await start("desk", (args) => (tried.push(args), args.includes("force")));
  await app.waitFor("label:结束 甲");
  expect(app.shows("label:结束 乙")).toBe(false);
  await app.press("label:结束整个 画图板");
  expect(tried).toEqual([]);
  expect(app.shows("结束整个“画图板”？它的 2 个进程会一起关掉")).toBe(true);
  await app.press("role:button[结束]");
  expect(tried).toEqual([["quit", "3", "1"]]);
  await app.press("role:button[强制结束]");
  expect(tried.at(-1)).toEqual(["quit", "3", "1", "force"]);
  await app.press("label:结束 甲");
  await app.press("role:button[结束]");
  expect(tried.at(-1)).toEqual(["end", "1", "1"]);
});
test("菜单栏：只有越线的那样变红", async () => {
  const { bars } = await start(null);
  expect(bars.at(-1)!.parts.map((p) => [p.text ?? "", p.alert])).toEqual([["", false], ["42%", false], ["68°", true]]);
  expect(bars.at(-1)!.tip).toBe("处理器 42%\n温度 68°");
});
test("小窗：打开时哪行都没选，点了才换；结束在同一行里确认", async () => {
  const tried: string[][] = [];
  const { app, line, plans } = await start(null, (args) => (tried.push(args), true));
  await app.host.send("bar", { icon: { x: 500, y: 0, width: 80, height: 24 }, screen: { x: 0, y: 24, width: 1080, height: 756 } } as never);
  await app.wait(50);
  await line(sample);
  await line(list);
  await app.waitFor("画图板");
  expect(plans.at(-1)!.slow.address).toBe(10);
  type Node = NonNullable<ReturnType<typeof app.accessibility>>;
  const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
  expect(flat(app.accessibility()).filter((n) => n.selected).map((n) => n.name)).toEqual([]);
  await app.press("label:结束整个 画图板");
  expect([tried.length, app.shows("结束整个 画图板？")]).toEqual([0, true]);
  await app.press("label:确定结束");
  expect(tried).toEqual([["quit", "3", "1"]]);
  await app.press("label:网络，↑ 0 K，↓ 2.0 M");
  expect([app.shows("192.168.1.5"), app.shows("画图板")]).toEqual([true, false]);
});
test("设置：点一下加减、换样子；提醒关了再开还是刚才的数", async () => {
  const { app, saved } = await start("settings");
  await app.waitFor("还能放 3 样");
  await app.press("label:磁盘剩余");
  expect(saved.at(-1)).toEqual({ id: "bar", value: "cpu.meter cpu.text heat.text free.text" });
  await app.press("label:处理器，数字 >> nth=0");
  await app.press("role:radio[曲线]");
  expect(saved.at(-1)!.value).toBe("cpu.meter cpu.graph heat.text free.text");
  await app.press("role:button[拿掉]");
  expect([saved.at(-1)!.value, app.shows("还能放 3 样")]).toEqual(["cpu.meter heat.text free.text", true]);
  await app.press("role:switch[温度提醒]");
  expect(saved.at(-1)).toEqual({ id: "heat", value: 0 });
  await app.press("role:switch[温度提醒]");
  expect(saved.at(-1)).toEqual({ id: "heat", value: 60 });
  await app.press("role:switch[处理器提醒]");
  expect(saved.at(-1)).toEqual({ id: "cpu", value: 80 });
});

const battery = { level: 82, cycles: 214, most: 1000, heat: 31, watts: -12.4, full: 5600, first: 6200, plugged: false, charging: false, left: 245 };
test("按应用记：平时不开程序；打开才开，列出谁在用；关了就停", async () => {
  const { app, programs, saved } = await start("network");
  await app.waitFor("看看是哪个应用在用网");
  expect(programs).toEqual(["sysmon"]);
  await app.press("role:button[开始记]");
  await app.wait(50);
  expect([saved.at(-1), programs]).toEqual([{ id: "usage", value: true }, ["sysmon", "netmon"]]);
  await app.host.send("program.line", { id: 2, line: JSON.stringify({ apps: [["画图板", 5_000_000, 50_000], ["读信", 5000, 0]], icons: {} }) });
  await app.waitFor("label:画图板，下载 5 MB，上传 50 KB");
  await app.press("role:radio[现在]");
  expect(app.shows("label:画图板，下载 1 MB/s，上传 10 KB/s")).toBe(true);
  await app.host.send("settings", { usage: false } as never);
  await app.wait(50);
  expect(programs.at(-1)).toBe("停 2");
});
test("电源：有电池才有电池那几块；设备打开了才问，低了提醒", async () => {
  const asked: string[] = [];
  const answers = (args: string[], name: string) => (asked.push(name), name === "btbattery" ? [{ name: "鼠标", parts: [{ "": 64 }], charging: false }, { name: "键盘", parts: [{ "": 18 }], charging: false }] : args[0] === "health" ? { health: 91, condition: "正常" } : true);
  const { app, told } = await start("power", answers, { sample: { battery } });
  await app.waitFor("91%");
  expect([app.shows("还能用 4 小时 5 分"), app.shows("214 次，设计 1000 次"), asked]).toEqual([true, true, ["sysmon"]]);
  await app.press("role:button[看设备电量]");
  await app.waitFor("键盘");
  expect(asked.filter((name) => name === "btbattery").length).toBe(1);
  expect(told).toEqual(["键盘 电量低"]);
});
test("没有电池的电脑不出现电池", async () => {
  const { app } = await start("power");
  await app.waitFor("处理器温度");
  expect([app.shows("电池健康"), app.shows("满电能装"), app.shows("蓝牙设备"), app.shows("看设备电量")]).toEqual([false, false, false, true]);
});
