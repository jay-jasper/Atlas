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
async function shown({ command = "desk", allowed = true, events = [make("1", "评审", at(H), at(H + 1)), make("2", "站会", at(H + 2), at(H + 2, 30), { repeats: true, repeat: "week" })], soon = [] as ReturnType<typeof make>[] } = {}) {
  const said: any[] = [];
  let all = events;
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.window", "ui.open", "ui.close", "ui.toast", "ui.key", "widget.set", "menuBar.menu", "notify.show", "activity.set", "menuBar.set", "settings.set"].map((name) => [name, null]));
  const tell = (line: unknown) => void app.host.send("program.line", { id: 1, line: JSON.stringify(line) }).catch(() => {}); // 测试结束后还没说完的不要紧
  const push = () => tell({ calendars, events: all, soon });
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1120, height: 760, host: { handlers: {
    ...quiet, "settings.all": { lead: 5, cover: "off", china: "off" }, "settings.list": [], "commands.hotkeyList": [], "db.run": (steps: unknown) => (steps as unknown[]).map(() => []), "program.start": 1,
    "program.write": (data: unknown) => {
      const m = JSON.parse((data as { text: string }).text);
      said.push(m);
      if (m.hidden || m.from) push();
      if (m.ask) tell({ allowed: true });
      if (m.find) tell({ found: all.filter((e) => e.title.includes(m.find)), for: m.for });
      if (!m.n) return true;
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
  await app.host.send("run", { command, input: null });
  await app.wait(50);
  const did = () => said.filter((m) => m.n).map(({ n: _, ...m }) => m);
  return { app, said, did, name: (title: string, from: number, to: number) => `role:button[${title} ${two(new Date(from).getHours())}:${two(new Date(from).getMinutes())}–${two(new Date(to).getHours())}:${two(new Date(to).getMinutes())}]` };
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
