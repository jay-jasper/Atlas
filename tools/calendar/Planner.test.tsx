import { expect, open, test } from "nsh/test";

const midnight = new Date().setHours(0, 0, 0, 0);
/** 今天几点。 */
const at = (hour: number, minute = 0, days = 0) => { const d = new Date(midnight); d.setDate(d.getDate() + days); return d.setHours(hour, minute, 0, 0); };
/** 打开时看得到的钟点，什么时候跑都一样。 */
const H = Math.min(18, Math.max(3, new Date().getHours()));
const two = (n: number) => String(n).padStart(2, "0");
const calendars = [{ id: "a", title: "工作", account: "iCloud", color: "#2f7de1", writable: true, default: true }, { id: "b", title: "家里", account: "iCloud", color: "#34a853", writable: true, default: false }];
const make = (id: string, title: string, start: number, end: number, more = {}) => ({ id, title, start, end, allDay: false, calendar: "工作", calendarId: "a", color: "#2f7de1", place: "", notes: "", writable: true, repeats: false, repeat: "", guests: 0, cut: false, ...more });

/** 假的本地程序：记下说过的话，按说的改自己那份日程。 */
async function shown({ command = "desk", allowed = true, events = [make("1", "评审", at(H), at(H + 1)), make("2", "站会", at(H + 2), at(H + 2, 30), { repeats: true, repeat: "week" })], soon = [] as ReturnType<typeof make>[], settings = {} as object, fail = "", input = null as object | null, chores = [] as object[]} = {}) {
  const said: any[] = [];
  const started: string[] = [];
  const toReminders: any[] = [];
  let all = events;
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.window", "ui.open", "ui.close", "ui.toast", "ui.key", "widget.set", "menuBar.menu", "clipboard.write", "notify.show", "activity.set", "menuBar.set", "settings.set"].map((name) => [name, null]));
  const tell = (line: unknown) => void app.host.send("program.line", { id: 1, line: JSON.stringify(line) }).catch(() => {}); // 测试结束后还没说完的不要紧
  const push = () => tell({ calendars, events: all, soon });
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1120, height: 760, host: { handlers: {
    ...quiet, "settings.all": { lead: 5, cover: "off", china: "off", ...settings }, "settings.list": [], "commands.hotkeyList": [], "db.run": (steps: unknown) => (steps as unknown[]).map(() => []), "program.start": (d: unknown) => { started.push((d as { name: string }).name); return (d as { name: string }).name === "reminders" ? 2 : 1; },
    "program.write": (data: unknown) => {
      const m = JSON.parse((data as { text: string }).text);
      if ((data as { id: number }).id === 2) {
        toReminders.push(m);
        const back = (line: object) => void app.host.send("program.line", { id: 2, line: JSON.stringify(line) }).catch(() => {});
        if (m.tick) back({ ticked: m.n });
        return true;
      }
      said.push(m);
      if (m.hidden || m.from) push();
      if (m.ask) tell({ allowed: true });
      if (m.find) tell({ found: all.filter((e) => e.title.includes(m.find)), for: m.for });
      if (!m.n) return true;
      if (fail && m.do !== "undo") { tell({ done: m.n, failed: fail }); return true; }
      if (m.do === "create") all = [...all, make(`new${m.n}`, m.set.title, m.set.start, m.set.end, { allDay: m.set.allDay })];
      if (m.do === "edit") all = all.map((e) => (e.id === m.id ? { ...e, ...m.set } : e));
      if (m.do === "remove") all = all.filter((e) => e.id !== m.id);
      tell({ done: m.n });
      push();
      return true;
    },
  } as never } } as never);
  tell({ hello: true });
  tell(allowed ? { allowed: true } : { allowed: false, asked: false });
  await app.wait(80); // 等它读完自己存的东西
  if (chores.length) await app.host.send("program.line", { id: 2, line: JSON.stringify({ allowed: true, asked: true, items: chores }) });
  await app.host.send("run", { command, input } as never);
  await app.wait(50);
  const did = () => said.filter((m) => m.n).map(({ n: _, ...m }) => m);
  return { app, said, did, started, toReminders, name: (title: string, from: number, to: number) => `role:button[${title} ${two(new Date(from).getHours())}:${two(new Date(from).getMinutes())}–${two(new Date(to).getHours())}:${two(new Date(to).getMinutes())}]` };
}

test("拖着改时间，拖下边改长短，能撤销；只点一下是打开卡片", async () => {
  const { app, did, name } = await shown();
  await app.drag(name("评审", at(H), at(H + 1)), { x: 0, y: 52 });
  await app.wait(50);
  expect(did()).toEqual([{ do: "edit", id: "1", at: at(H), rest: false, set: { start: at(H + 1), end: at(H + 2), allDay: false } }]);
  expect(app.count("role:dialog")).toBe(0);
  await app.drag("id:edge 1", { x: 0, y: 26 });
  await app.wait(50);
  expect(did()[1].set).toEqual({ start: at(H + 1), end: at(H + 2, 30), allDay: false });
  await app.keyboard.press("mod+z");
  expect(did().at(-1)).toEqual({ do: "undo", of: 2 });
  await app.press(name("评审", at(H + 1), at(H + 2, 30)));
  expect([app.count("role:dialog"), did().length]).toEqual([1, 3]);
});
test("重复的先问改哪几次；换日历只能以后都改；没改的不交", async () => {
  const { app, did, name } = await shown();
  await app.drag(name("站会", at(H + 2), at(H + 2, 30)), { x: 0, y: 52 });
  expect([did().length, app.shows("role:button[只改这一次]")]).toEqual([0, true]);
  await app.press("role:button[以后都改]");
  expect(did()[0]).toEqual({ do: "edit", id: "2", at: at(H + 2), rest: true, set: { start: at(H + 3), end: at(H + 3, 30), allDay: false } });
  await app.press(name("站会", at(H + 3), at(H + 3, 30)));
  await app.press("role:button[修改]");
  await app.clear("label:标题");
  await app.type("label:标题", "晨会");
  await app.press("role:button[改好了]");
  await app.press("role:button[只改这一次]");
  expect(did()[1]).toEqual({ do: "edit", id: "2", at: at(H + 3), rest: false, set: { title: "晨会" } });
});
test("大窗口里写一句就建好，重复的真的重复；照原话写就不动", async () => {
  const { app, did } = await shown();
  await app.press("role:button[新建日程]");
  await app.type("label:写一句", "每周一早上9点 站会");
  await app.press("role:button[加进日历]");
  const { set } = did()[0];
  expect([did()[0].do, set.title, set.repeat, new Date(set.start).getDay(), new Date(set.start).getHours(), set.end - set.start]).toEqual(["create", "站会", "week", 1, 9, 3_600_000]);
  await app.press("role:button[新建日程]");
  await app.type("label:写一句", "后天 三点建议");
  await app.press("role:button[照原话写]");
  await app.press("role:button[加进日历]");
  expect(did()[1].set.title).toBe("后天 三点建议");
});
test("删掉不用问，有参加人的才问；搜全部日程，点了就打开那天", async () => {
  const far = make("9", "很久以前的评审", at(9, 0, -300), at(H, 0, -300), { guests: 3 });
  const { app, did, said, name } = await shown({ events: [make("1", "评审", at(H), at(H + 1)), far] });
  await app.press(name("评审", at(H), at(H + 1)));
  await app.press("role:button[删除]");
  expect(did()).toEqual([{ do: "remove", id: "1", at: at(H), rest: false }]);
  await app.type("label:搜全部日程", "以前");
  await app.wait(400);
  await app.waitFor("很久以前的评审");
  expect(said.filter((m) => m.find).map((m) => m.find)).toEqual(["以前"]);
  await app.press("很久以前的评审");
  await app.waitFor("role:dialog");
  await app.press("role:button[删除]");
  expect(did().length).toBe(1);
  await app.press("role:button[还是删掉]");
  expect(did()[1].id).toBe("9");
});
test("第一次用：先看示例，点了允许才问系统", async () => {
  const { app, said } = await shown({ allowed: false });
  expect([app.shows("换成你自己的一周"), said.some((m) => m.ask)]).toEqual([true, false]);
  await app.press("role:button[允许读日历]");
  await app.wait(50);
  expect([said.some((m) => m.ask), app.shows("换成你自己的一周")]).toEqual([true, false]);
});
test("两场都能进就列出来，不替用户选", async () => {
  const now = Date.now();
  const soon = [make("1", "评审", now - 15 * 60_000, now + 45 * 60_000, { link: "https://a" }), make("2", "周会", now + 5 * 60_000, now + 30 * 60_000, { link: "https://b" }), make("3", "晚点的", now + 300 * 60_000, now + 330 * 60_000, { link: "https://c" })];
  const { app } = await shown({ command: "join", soon });
  const asked = app.host.calls().filter((c) => c.name === "ui.open").map((c) => c.data);
  expect(asked).toEqual([{ command: "soon", input: { id: "join" } }]);
  await app.host.send("run", { command: "soon", input: { id: "join" } });
  await app.wait(50);
  expect(["评审", "周会", "晚点的"].map((t) => app.shows(t))).toEqual([true, true, false]);
});
test("菜单栏：放了图标才写字；小窗打开时没有选中的，写一句就加", async () => {
  const now = Date.now();
  const { app, did } = await shown({ command: "nothing", soon: [make("1", "评审", now + 23 * 60_000 - 5000, now + 60 * 60_000, { link: "https://a" })] });
  const bars = () => app.host.calls().filter((c) => c.name === "menuBar.set").map((c) => (c.data as { parts: { text?: string }[] }).parts.map((p) => p.text).filter(Boolean).join());
  expect(bars()).toEqual([]);
  await app.host.send("look", { chinese: true, bar: true } as never);
  await app.wait(20);
  expect(bars()).toEqual(["23 分 评审"]);
  await app.host.send("bar", { icon: { x: 900, y: 0, width: 60, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } });
  await app.wait(50);
  type Node = NonNullable<ReturnType<typeof app.accessibility>>;
  const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
  const chosen = () => flat(app.accessibility()).filter((n) => n.selected).length;
  expect([app.shows("role:button[入会]"), chosen()]).toEqual([true, 0]);
  await app.keyboard.press("right");
  expect(chosen()).toBe(1);
  await app.type("label:写一句，加进日历", "三天后 体检");
  await app.keyboard.press("enter");
  await app.wait(50);
  expect([did()[0].do, did()[0].set.title, did()[0].set.allDay, did()[0].set.start]).toEqual(["create", "体检", true, at(0, 0, 3)]);
});

type App = Awaited<ReturnType<typeof shown>>["app"];
type Node = NonNullable<ReturnType<App["accessibility"]>>;
const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
const chosen = (app: App) => flat(app.accessibility()).filter((n) => n.selected && n.role !== "tab").map((n) => n.label?.split(" ")[0]);
const today = (new Date().getDay() - 0 + 7) % 7; // 假的本地程序不说一周从哪天开始，照周日算
test("按住空白往下拖就是一段，松手填标题，回车写进去；单击仍是一小时", async () => {
  const { app, did } = await shown({ events: [] });
  await app.wait(60);
  await app.drag(`id:column ${today}`, { x: 0, y: 39 });
  await app.wait(60);
  expect([app.count("role:dialog"), did().length]).toEqual([1, 0]);
  await app.type("label:写一句", "对方案");
  await app.submit("label:写一句");
  await app.wait(60);
  const { set } = did()[0];
  expect([set.title, set.end - set.start, new Date(set.start).getDay(), new Date(set.start).getMinutes() % 15]).toEqual(["对方案", 45 * 60_000, new Date().getDay(), 0]);
  await app.keyboard.press("mod+z");
  await app.press(`id:column ${(today + 1) % 7}`);
  await app.submit("label:写一句");
  await app.wait(60);
  expect(did().at(-1).set.end - did().at(-1).set.start).toBe(3_600_000);
});
test("没写进去：写好的字还在，原因写在卡片里", async () => {
  const { app } = await shown({ events: [], fail: "这份日历只能看" });
  await app.press("role:button[新建日程]");
  await app.type("label:写一句", "对方案");
  await app.press("role:button[加进日历]");
  await app.wait(60);
  expect([app.count("role:dialog"), app.shows("role:alert"), app.shows("这份日历只能看")]).toEqual([1, true, true]);
});
test("键盘：打开时没有选中的，方向键走，回车看，⌫ 删，问号列出键", async () => {
  const { app, did } = await shown({ events: [make("1", "评审", at(H), at(H + 5)), make("2", "站会", at(H + 5), at(H + 5, 30), { repeats: true, repeat: "week" })] });
  expect(chosen(app)).toEqual([]);
  await app.keyboard.press("down");
  expect(chosen(app)).toEqual(["评审"]);
  await app.keyboard.press("down");
  await app.keyboard.press("backspace");
  await app.wait(40);
  // 重复的先问删哪几次
  expect([did().length, app.shows("role:button[只删这一次]")]).toEqual([0, true]);
  await app.keyboard.press("escape");
  await app.keyboard.press("up");
  await app.keyboard.press("enter");
  await app.wait(40);
  expect(app.shows("role:button[修改]")).toBe(true);
  await app.keyboard.press("escape");
  await app.keyboard.press("backspace");
  await app.wait(40);
  expect(did()).toEqual([{ do: "remove", id: "1", at: at(H), rest: false }]);
  await app.keyboard.press("shift+/");
  expect(app.shows("role:header[快捷键]")).toBe(true);
  await app.keyboard.press("escape");
  expect(app.shows("role:header[快捷键]")).toBe(false);
});
test("看不见的写在边上，点了滚过去", async () => {
  const { app } = await shown({ events: [make("1", "很早", at(0, 10), at(0, 40)), make("2", "很晚", at(23, 10), at(23, 50))] });
  await app.wait(80);
  const hints = () => ["上面", "下面"].map((w) => app.count(`role:button[${w}还有 1 件]`));
  const before = hints();
  expect(before[0]! + before[1]!).toBeGreaterThan(0);
  const which = before[0] ? "上面" : "下面";
  await app.press(`role:button[${which}还有 1 件]`);
  await app.wait(500);
  expect(app.count(`role:button[${which}还有 1 件]`)).toBe(0);
});
test("右键日程：复制链接、挪到明天、删除；右键空格子能新建", async () => {
  const { app, did, name } = await shown({ events: [make("1", "评审", at(H), at(H + 1), { link: "https://a" })] });
  await app.rightClick(name("评审", at(H), at(H + 1)));
  expect(app.menu()!.map((m) => m.label)).toEqual(["加入会议", "复制会议链接", "看它", "复制时间", "挪到明天", "删除"]);
  await app.chooseMenuItem("复制会议链接");
  await app.wait(40);
  expect(JSON.stringify(app.host.calls().find((c) => c.name === "clipboard.write")?.data)).toContain("https://a");
  await app.rightClick(name("评审", at(H), at(H + 1)));
  await app.chooseMenuItem("挪到明天");
  await app.wait(40);
  expect(did()).toEqual([{ do: "edit", id: "1", at: at(H), rest: false, set: { start: at(H, 0, 1), end: at(H + 1, 0, 1), allDay: false } }]);
  await app.rightClick(`id:column ${(today + 3) % 7}`);
  expect(app.menu()!.map((m) => m.label).at(-1)).toBe("把复制的一句话贴成日程");
  await app.chooseMenuItem(app.menu()![0]!.label);
  expect(app.count("role:dialog")).toBe(1);
});
test("拖到右边停住就翻到下一周，松手落在那一周；只碰一下边不翻", async () => {
  const { app, did, name } = await shown({ events: [make("1", "评审", at(H), at(H + 1))]});
  const far = 1120 - 8 - (236 + 58 + ((1120 - 236 - 58) / 7) * (today + 0.5));
  await app.dragAndHold(name("评审", at(H), at(H + 1)), { x: far, y: 0 });
  await app.wait(900);
  await app.drop();
  await app.wait(60);
  expect(did()).toHaveLength(1);
  // 最右边那一列是周六，翻了一页就是下周六
  expect([did()[0].set.start, did()[0].set.end - did()[0].set.start]).toEqual([at(H, 0, 6 - today + 7), 3_600_000]);
  const quick = await shown({ events: [make("1", "评审", at(H), at(H + 1))] });
  await quick.app.drag(name("评审", at(H), at(H + 1)), { x: far, y: 0 });
  await quick.app.wait(60);
  expect(quick.did().map((m) => m.set.start)).toEqual(today === 6 ? [] : [at(H, 0, 6 - today)]);
});
test("日视图：点一场在右边看，没选就列后两天", async () => {
  const { app, name } = await shown({ events: [make("1", "评审", at(H), at(H + 1)), make("2", "体检", at(9, 0, 1), at(10, 0, 1)), make("3", "聚餐", at(18, 0, 2), at(20, 0, 2)), make("4", "再往后", at(9, 0, 3), at(10, 0, 3))] });
  await app.press("role:radio[日]");
  await app.wait(60);
  expect(["体检", "聚餐", "再往后"].map((t) => app.shows(t))).toEqual([true, true, false]);
  await app.press(name("评审", at(H), at(H + 1)));
  await app.wait(40);
  expect([app.count("role:dialog"), app.shows("role:button[修改]"), app.shows("体检")]).toEqual([0, true, false]);
});
test("提醒事项默认关着，不启动；开着才列出来，打勾告诉它，过期的跟到今天", async () => {
  expect((await shown()).started).toEqual(["calendar"]);
  const day = (n: number) => { const d = new Date(at(0, 0, n)); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
  const one = { list: "家里", color: "#ff9500", notes: "", made: 1 };
  const { app, started, toReminders, did } = await shown({ events: [], settings: { reminders: true }, chores: [{ ...one, id: "x", title: "买牛奶", day: day(0) }, { ...one, id: "y", title: "续护照", day: day(-20) }, { ...one, id: "z", title: "没定日子的" }] });
  await app.wait(60);
  expect([started, app.shows("买牛奶"), app.shows("续护照，晚了 20 天"), app.shows("没定日子的")]).toEqual([["calendar", "reminders"], true, true, false]);
  await app.press("role:checkbox[提醒事项“买牛奶”]");
  await app.wait(60);
  expect([toReminders.filter((m) => m.tick).map((m) => [m.tick, m.done]), app.count("role:dialog"), app.shows("买牛奶"), did().length]).toEqual([[["x", true]], 0, true, 0]);
});
test("周数默认没有，打开就写在周、月和小月历上", async () => {
  const off = await shown();
  expect(flat(off.app.accessibility()).some((n) => /^第 \d+ 周$/.test(n.label ?? ""))).toBe(false);
  const { app } = await shown({ settings: { weeks: true } });
  const count = () => flat(app.accessibility()).filter((n) => /^第 \d+ 周$/.test(n.label ?? "")).length;
  expect(count()).toBe(1);
  await app.press("role:radio[月]");
  await app.wait(40);
  expect(count()).toBeGreaterThan(3);
});
test("别的工具交来一句话：填进输入框，按了回车才写", async () => {
  const { app, did } = await shown({ command: "month", input: { text: "明天 15:00-16:00 交周报" } });
  const typed = app.host.calls().filter((c) => c.name === "ui.set").map((c) => (c.data as { query?: string }).query).filter(Boolean);
  expect([typed, did().length]).toEqual([["明天 15:00-16:00 交周报"], 0]);
  await app.host.send("query", { text: typed[0]! });
  await app.host.send("key", { key: "enter" });
  await app.wait(60);
  expect([did()[0].do, did()[0].set.title, did()[0].set.start, did()[0].set.end]).toEqual(["create", "交周报", at(15, 0, 1), at(16, 0, 1)]);
});
test("菜单栏右键：新建打开大窗口就能写；小窗先摆一周，展开才是整月", async () => {
  const { app } = await shown({ command: "nothing" });
  await app.host.send("look", { chinese: true, bar: true } as never);
  await app.host.send("bar", { icon: { x: 900, y: 0, width: 60, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } });
  await app.wait(60);
  const cells = () => flat(app.accessibility()).filter((n) => /^\d+月\d+日/.test(n.label ?? "")).length;
  expect(cells()).toBe(7);
  await app.press("role:button[看整个月]");
  await app.wait(40);
  expect(cells()).toBeGreaterThan(27);
  await app.host.send("barItem", { id: "new" });
  await app.wait(80);
  expect(app.shows("label:写一句")).toBe(true);
});
