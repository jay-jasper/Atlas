import { expect, open, test } from "nsh/test";

const G = 1024 ** 3;
const START = 1_800_000_000_000;
const sample = { cpu: 42, cores: [80, 4], gpu: null, memory: { used: 8 * G, all: 16 * G, compressed: G, swap: 0, pressure: 1 }, read: 0, write: 0, down: 2_000_000, up: 0, free: 5e11, size: 1e12, fans: [], heat: 68, power: null, address: "192.168.1.5", disks: [] };
const one = (pid: number, name: string, cpu: number, memory: number, mine: boolean, app = 0) => ({ pid, started: "1", cpu, memory, mine, name, app });
const list = { programs: [one(1, "甲", 10, 3 * G, true), one(2, "乙", 90, G, false), one(3, "画图", 5, G, true, 3), one(4, "画图助手", 20, G, true, 3)], apps: [{ pid: 3, started: "1", mine: true, name: "画图板", icon: "p" }], icons: {} };
const look = { chinese: true, language: "zh", bar: true };

async function start(command: string | null, end: (args: string[]) => unknown = () => true, more: { settings?: object; sample?: object; on?: "windows" } = {}) {
  /** 开始听、停下了什么。 */
  const heard: string[] = [];
  const names = new Map<string, string>();
  const listen = (name: string) => (data: unknown) => { heard.push(name); names.set((data as { job: string }).job, name); return null; };
  const ears = { stats: "", list: "" };
  let plan: { every: number; list: number; slow: Record<string, number> } = { every: 0, list: 0, slow: {} };
  let finish = (_: unknown) => {};
  const told: string[] = [];
  const plans: { every: number; list: number; slow: Record<string, number> }[] = [];
  const bars: { parts: { text?: string; alert?: boolean }[]; tip: string }[] = [];
  const menus: { id?: string; symbol?: string; on?: boolean; command?: string }[][] = [];
  const saved: { id: string; value: unknown }[] = [];
  let settings: Record<string, unknown> = { bar: "cpu.meter cpu.text heat.text", cpu: 0, memory: false, minutes: 5, heat: 60, heatMinutes: 5, memoryMinutes: 5, free: 0, ...more.settings };
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.toast": null, "ui.card": null, "widget.set": null, "commands.hotkeyList": [], "settings.all": async () => settings,
    "notify.show": async (data: unknown) => void told.push(((d) => (d.body ? `${d.title}。${d.body}` : d.title))(data as { title: string; body?: string })),
    "menuBar.set": async (data: unknown) => void bars.push(data as never), "menuBar.menu": async (data: unknown) => void menus.push((data as { items: never[] }).items),
    "settings.set": async (data: unknown) => { const { id, value } = data as { id: string; value: unknown }; saved.push({ id, value }); settings = { ...settings, [id]: value }; void app.host.send("settings", settings as never); },
    "db.run": async (steps: unknown) => (steps as unknown[]).map(() => []), "system.kinds": ["cpu", "heat", ...(more.sample ? ["battery"] : [])],
    "system.stats": async (data: unknown) => {
      const { job, kinds, every, slower } = data as { job: string; kinds: string[]; every: number; slower?: Record<string, number> };
      const list = kinds.includes("programs");
      ears[list ? "list" : "stats"] = job;
      plan = list ? { ...plan, list: every } : { ...plan, every, slow: slower! };
      plans.push(plan);
    },
    "job.stop": async (data: unknown) => {
      const { id } = data as { id: string };
      if (id === ears.list) { ears.list = ""; plans.push((plan = { ...plan, list: 0 })); }
      if (names.has(id)) heard.push(`停 ${names.get(id)}`);
    },
    "net.onCheck": listen("量网络"), "net.onUsage": listen("记网速"),
    "net.speed": (data: unknown) => { listen("测速")(data); return new Promise((done) => (finish = done)); },
    "system.batteryHealth": async () => end(["health"]), "system.devices": async () => end(["devices"]),
    "processes.quit": async (data: unknown) => { const { pid, started, app, force } = data as { pid: number; started: string; app?: boolean; force: boolean }; return end([app ? "quit" : "end", String(pid), started, ...(force ? ["force"] : [])]); },
    "processes.slow": async (data: unknown) => { const { all, on } = data as { all: { pid: number; started: string }[]; on: boolean }; return end(["slow", on ? "on" : "off", ...all.flatMap((one) => [String(one.pid), one.started])]); },
  };
  const app = await open("./App.tsx", { platform: more.on ?? "macos", locale: "zh-CN", width: 1080, height: 780, clock: { time: START }, host: { handlers, params: look } } as never);
  const say = async (id: string | undefined, what: object) => { if (id) await app.host.send("job", { id, what } as never); };
  /** 一次的数，或者一次程序列表；没在听就没人收。 */
  const line = (message: object) => "programs" in message ? say(ears.list, { say: { programs: message } }) : (({ cpu, cores, read, write, down, up, free, size, ...rest }) => say(ears.stats, { say: { ...rest, cpu: { all: cpu, cores }, disk: { read, write }, network: { down, up }, space: { free, size } } }))(message as typeof sample);
  const tell = (name: string, what: object) => say([...names].findLast(([, one]) => one === name)?.[0], { say: what });
  await app.wait(20);
  await app.host.send("look", look as never);
  await line({ ...sample, ...more.sample });
  if (command) {
    await app.host.send("run", { command, input: null });
    await app.wait(50);
    await line({ ...sample, ...more.sample });
    await line(list);
  }
  return { app, told, heard, line, tell, plans, bars, saved, menus, finish: (found: unknown) => finish(found), fall: () => say(ears.stats, { ended: "failed:restarted" }) };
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
  expect([app.shows("画图助手"), app.shows("整机功率"), app.shows("68°")]).toEqual([false, false, true]);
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
  expect(app.shows("结束整个“画图板”？2 个进程会一起关闭。")).toBe(true);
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
  expect(app.shows("192.168.1.5")).toBe(true);
  await app.press("label:网络，↑ 0 K，↓ 2.0 M");
  expect(app.shows("192.168.1.5")).toBe(false);
});
test("设置：点一下加减、换样子；提醒关了再开还是刚才的数", async () => {
  const { app, saved } = await start("settings");
  await app.waitFor("还可添加 3 项");
  await app.press("label:磁盘剩余");
  expect(saved.at(-1)).toEqual({ id: "bar", value: "cpu.meter cpu.text heat.text free.text" });
  await app.press("label:处理器，数字 >> nth=0");
  await app.press("role:radio[曲线]");
  expect(saved.at(-1)!.value).toBe("cpu.meter cpu.graph heat.text free.text");
  await app.press("role:button[移除]");
  expect([saved.at(-1)!.value, app.shows("还可添加 3 项")]).toEqual(["cpu.meter heat.text free.text", true]);
  await app.press("role:switch[温度提醒]");
  expect(saved.at(-1)).toEqual({ id: "heat", value: 0 });
  await app.press("role:switch[温度提醒]");
  expect(saved.at(-1)).toEqual({ id: "heat", value: 60 });
  await app.press("role:switch[处理器提醒]");
  expect(saved.at(-1)).toEqual({ id: "cpu", value: 80 });
});

const battery = { level: 82, cycles: 214, most: 1000, heat: 31, watts: -12.4, full: 5600, first: 6200, plugged: false, charging: false, left: 245 };
test("按应用记：平时不开程序；打开才开，列出谁在用；关了就停", async () => {
  const { app, heard, tell, saved } = await start("network");
  await app.waitFor("查看使用网络的应用");
  expect(heard).toEqual(["量网络"]);
  await app.press("role:button[开始记录]");
  await app.wait(50);
  expect([saved.at(-1), heard]).toEqual([{ id: "usage", value: true }, ["量网络", "记网速"]]);
  await tell("记网速", { apps: [{ app: "画图板", down: 5_000_000, up: 50_000 }, { app: "读信", down: 5000, up: 0 }], icons: {}, seconds: 5 });
  await app.waitFor("label:画图板，下载 5 MB，上传 50 KB");
  await app.press("role:radio[现在]");
  expect(app.shows("label:画图板，下载 1 MB/s，上传 10 KB/s")).toBe(true);
  await app.host.send("settings", { usage: false } as never);
  await app.wait(50);
  expect(heard.at(-1)).toBe("停 记网速");
});
test("Windows 上没有按应用记，网络那一页和设置里都不提", async () => {
  const { app, heard } = await start("network", undefined, { on: "windows", settings: { usage: undefined } });
  await app.waitFor("本地地址 192.168.1.5");
  expect([app.shows("查看使用网络的应用"), heard]).toEqual([false, ["量网络"]]);
  await app.host.send("run", { command: "settings", input: null });
  await app.waitFor("显示蓝牙设备电量");
  expect([app.shows("按应用记录网络用量"), app.shows("每 10 分钟读取一次已连接的设备")]).toEqual([false, true]);
});
test("电源：有电池才有电池那几块；设备打开了才问，低了提醒", async () => {
  const asked: string[] = [];
  const answers = ([what = ""]: string[]) => (asked.push(what), what === "devices" ? [{ name: "鼠标", parts: [{ part: "", level: 64 }], charging: false }, { name: "键盘", parts: [{ part: "", level: 18 }], charging: false }] : what === "health" ? { percent: 91, state: "normal" } : true);
  const { app, told } = await start("power", answers, { sample: { battery } });
  await app.waitFor("91%");
  expect([app.shows("剩余 4 小时 5 分"), app.shows("214 次，设计寿命 1000 次"), asked]).toEqual([true, true, ["health"]]);
  await app.press("role:button[显示设备电量]");
  await app.waitFor("键盘");
  expect(asked.filter((name) => name === "devices").length).toBe(1);
  expect(told).toEqual(["键盘 电量低。18%"]);
});
test("网络好不好：说清断在哪；点了才测速，离开就停；没在看就不量", async () => {
  const { app, heard, tell, finish } = await start("network");
  const look = (message: object) => tell("量网络", message);
  await app.waitFor("正在检查网络…");
  const good = { up: true, wifi: true, signal: -52, router: 4, outer: "ok", delay: 30, costly: false };
  await look(good);
  await app.waitFor("网络正常");
  expect([app.shows("label:Wi-Fi 信号，好，-52 dBm"), app.shows("label:到路由器，4 ms"), app.shows("label:到互联网，30 ms")]).toEqual([true, true, true]);
  for (let i = 0; i < 2; i++) await look({ up: true, wifi: true, signal: -52, router: 5, outer: "down" });
  await app.waitFor("无法连接互联网");
  for (let i = 0; i < 6; i++) await look({ up: true, wifi: true, signal: -52, outer: "down" });
  expect(app.shows("路由器无响应")).toBe(true);
  expect(heard).toEqual(["量网络"]);
  await app.press("role:button[开始测速]");
  await app.wait(50);
  expect(heard.at(-1)).toBe("测速");
  finish({ down: 312e6, up: 48e6, used: 4e8 });
  await app.waitFor("↓ 312 Mbps");
  expect(app.shows("可供多人同时观看 4K 视频。本次使用了 400 MB。")).toBe(true);
  await app.press("role:button[重新测速]");
  await app.wait(50);
  await app.press("role:radio[概览]");
  await app.wait(50);
  expect(heard.slice(-2).sort()).toEqual(["停 测速", "停 量网络"]);
});
test("没有电池的电脑不出现电池", async () => {
  const { app } = await start("power");
  await app.waitFor("处理器温度");
  expect([app.shows("电池健康"), app.shows("满电容量"), app.shows("蓝牙设备"), app.shows("显示设备电量")]).toEqual([false, false, false, true]);
});

/** 往后走 `seconds` 秒，每十秒来一次数；中间要列程序就给。 */
async function pass({ app, line }: Awaited<ReturnType<typeof start>>, seconds: number, s: object, programs: object) {
  for (let t = 10; t <= seconds; t += 10) { app.clock!.setSystemTime(START + 60_000 + t * 1000); await line({ ...sample, heat: 50, ...s }); await line(programs); await line(programs); }
}
const hot = { ...list, programs: [{ ...one(3, "画图", 134, G, true, 3), write: 5e6 }, one(2, "乙", 60, G, false)] };
test("第一句话：连着十秒才说谁在拖慢；旁边能结束；放慢了单独列着，能恢复", async () => {
  const ran: string[][] = [];
  const it = await start("desk", (args) => (ran.push(args), args[0] === "slow" ? 1 : true), { settings: { heat: 0 } });
  const { app, line } = it;
  await app.waitFor("一切正常");
  await line(hot);
  expect(app.shows("画图板 在拖慢电脑")).toBe(false);
  await pass(it, 20, { cpu: 90 }, hot);
  await app.waitFor("画图板 在拖慢电脑");
  expect(app.shows("占用 1.3 个核心，已经 1 分钟")).toBe(true);
  await app.press("role:button[放慢]");
  expect(ran.at(-1)).toEqual(["slow", "on", "3", "1"]);
  await app.press("label:恢复 画图板");
  expect(ran.at(-1)).toEqual(["slow", "off", "3", "1"]);
  await app.press("role:button[结束]");
  await app.press("role:button[结束]");
  expect(ran.at(-1)).toEqual(["quit", "3", "1"]);
});
test("最忙的是系统的：只说，不给结束和放慢", async () => {
  const it = await start("desk", undefined, { settings: { heat: 0 } });
  const { app } = it;
  await app.waitFor("一切正常");
  const system = { ...list, programs: [one(2, "乙", 160, G, false)] };
  await pass(it, 20, {}, system);
  await app.waitFor("乙 在拖慢电脑");
  expect([app.shows("role:button[结束]"), app.shows("role:button[放慢]")]).toEqual([false, false]);
});
test("没人看时出事：才列程序，记下是谁，提醒里写上；之后能翻看", async () => {
  const { app, line, plans, told, bars } = await start(null, undefined, { settings: { cpu: 80, minutes: 1, blame: true, bar: "cpu.text", heat: 0 } });
  expect(plans.at(-1)!.list).toBe(0);
  const at = async (t: number) => { app.clock!.setSystemTime(START + t * 1000); await line({ ...sample, cpu: 92 }); };
  await at(10); await at(21); await app.wait(20);
  expect(plans.at(-1)!.list).toBe(3);
  await line(hot); await line(hot); await app.wait(20);
  expect(plans.at(-1)!.list).toBe(0);
  await at(80);
  expect(told).toEqual(["处理器已持续 1 分钟高于 80%。画图板 占了 1.3 个核心"]);
  expect(bars.at(-1)!.parts.map((p) => p.text)).toEqual(["画图板 134%", "92%"]);
  await app.host.send("run", { command: "desk", input: null });
  await app.press("role:radio[历史记录 1]");
  await app.waitFor("处理器曾达到 92%");
  expect([app.shows("画图板"), app.shows("1.3 个核心"), app.shows("仍在持续")]).toEqual([true, true, true]);
});
test("右键菜单：每项有图标；一小时内别提醒，提醒就真的不来", async () => {
  const it = await start(null, undefined, { settings: { cpu: 50, minutes: 1, heat: 0 } });
  const { app, menus, told } = it;
  expect(menus.at(-1)!.every((one) => (one as unknown) === "-" || Boolean(one.symbol))).toBe(true);
  await app.host.send("barItem", { id: "quiet" } as never);
  await app.waitUntil(() => menus.at(-1)!.at(-1)!.on === true);
  await pass(it, 90, { cpu: 90 }, list);
  expect(told).toEqual([]);
  await app.host.send("barItem", { id: "quiet" } as never);
  await app.waitUntil(() => menus.at(-1)!.at(-1)!.on === false);
  await pass(it, 180, { cpu: 90 }, list);
  expect(told.length).toBe(1);
});
test("键盘：打开时没选着；按了方向键才选，⌘⌫ 问要不要结束", async () => {
  const { app } = await start("desk");
  await app.waitFor("label:画图板，2 个进程");
  const desk = app.keyboard;
  await desk.press("mod+backspace");
  expect(app.shows("role:alert")).toBe(false);
  await desk.press("down"); await desk.press("down"); await desk.press("right");
  expect(app.shows("画图助手")).toBe(true);
  await desk.press("mod+backspace");
  expect(app.shows("结束整个“画图板”？2 个进程会一起关闭。")).toBe(true);
});
test("监控程序已停止：旧数留着，点“重新开始”再开一个", async () => {
  const { app, plans, fall } = await start("desk", undefined, { settings: { heat: 0 } });
  await app.waitFor("一切正常");
  await fall();
  await app.waitFor("监控程序已停止");
  const before = plans.length;
  await app.press("role:button[重新启动]");
  await app.waitUntil(() => plans.length > before);
  expect(app.shows("监控程序已停止")).toBe(false);
});
