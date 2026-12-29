import { expect, open, test } from "nsh/test";
import { current, delays, due, finish, inInbox, LATER, lay, listsOf, momentOf, postpone, smallOf, stale, type Todo, untimed } from "./plan";
import { isLink, sorted } from "./source";
import { next, read } from "../shared/when";

/** 周一上午十点半。 */
const now = new Date(2026, 11, 28, 10, 30);
const get = (text: string) => { const { title, day, time, repeat } = read(text, now); return [title, day, time === null ? null : `${Math.floor(time / 60)}:${String(time % 60).padStart(2, "0")}`, repeat]; };
const all = (cases: [string, ...unknown[]][]) => { for (const [text, ...want] of cases) expect([text, ...get(text)]).toEqual([text, ...want]); };

test("中文：哪天几点", () => all([
  ["明天下午三点 交周报", "交周报", "2026-12-29", "15:00", ""],
  ["周五 发版", "发版", "2027-01-01", null, ""],
  ["跟老王明天下午3点半开会", "跟老王开会", "2026-12-29", "15:30", ""],
  ["下周三 10:30 评审", "评审", "2027-01-06", "10:30", ""],
  ["今晚8点看电影", "看电影", "2026-12-28", "20:00", ""],
  ["今晚十二点 抢票", "抢票", "2026-12-29", "0:00", ""],
  ["后天中午 吃饭", "吃饭", "2026-12-30", "12:00", ""],
  ["1月5日 早上九点一刻 体检", "体检", "2027-01-05", "9:15", ""],
  ["十二月三十一号 总结", "总结", "2026-12-31", null, ""],
  ["15号 交房租", "交房租", "2027-01-15", null, ""],
  ["三天后 取快递", "取快递", "2026-12-31", null, ""],
  ["半小时后 关火", "关火", "2026-12-28", "11:00", ""],
  ["两个半小时后 取衣服", "取衣服", "2026-12-28", "13:00", ""],
  ["提醒我 3点 打电话", "打电话", "2026-12-28", "15:00", ""],
  ["9点 站会", "站会", "2026-12-29", "9:00", ""],
  ["今天9点 站会", "站会", "2026-12-28", "9:00", ""],
  ["周一 9点 站会", "站会", "2027-01-04", "9:00", ""],
  ["周末 洗车", "洗车", "2027-01-02", null, ""],
]));
test("英文：哪天几点", () => all([
  ["tomorrow 3pm send report", "send report", "2026-12-29", "15:00", ""],
  ["send report by Friday", "send report", "2027-01-01", null, ""],
  ["lunch with Sam on Friday at 12:30", "lunch with Sam", "2027-01-01", "12:30", ""],
  ["call mom tonight at 8", "call mom", "2026-12-28", "20:00", ""],
  ["dentist jan 5 at 9am", "dentist", "2027-01-05", "9:00", ""],
  ["next monday review", "review", "2027-01-04", null, ""],
  ["tea in 30 minutes", "tea", "2026-12-28", "11:00", ""],
  ["remind me to stretch at noon", "stretch", "2026-12-28", "12:00", ""],
]));
test("多久一次", () => all([
  ["每天 8:00 吃药", "吃药", "2026-12-29", "8:00", "day"],
  ["每晚十点 关灯", "关灯", "2026-12-28", "22:00", "day"],
  ["每个工作日 9点半 站会", "站会", "2026-12-29", "9:30", "workday"],
  ["每周五下午四点 周报", "周报", "2027-01-01", "16:00", "week"],
  ["每周一次 大扫除", "大扫除", "2026-12-28", null, "week"],
  ["每月10号 还信用卡", "还信用卡", "2027-01-10", null, "month"],
  ["every friday 4pm report", "report", "2027-01-01", "16:00", "week"],
  ["water plants every day", "water plants", "2026-12-28", null, "day"],
]));
test("不是时间的不动", () => all([
  ["整理周五的会议纪要", "整理周五的会议纪要", null, null, ""],
  ["提三点建议", "提三点建议", null, null, ""],
  ["早一点睡", "早一点睡", null, null, ""],
  ["多喝一点水", "多喝一点水", null, null, ""],
  ["坐3号线", "坐3号线", null, null, ""],
  ["read Friday’s notes", "read Friday’s notes", null, null, ""],
  ["write daily report", "write daily report", null, null, ""],
  ["buy 2 apples", "buy 2 apples", null, null, ""],
  ["明天", "", "2026-12-29", null, ""],
]));

const make = (id: string, more: Partial<Todo> = {}): Todo => ({ id, title: id, day: null, time: null, repeat: "", first: more.day ?? null, note: null, noteTitle: "", done: null, made: 0, changed: 0, told: null, ...LATER, ...more });
test("下一次：工作日跳过周末，每月 31 号遇到小月不走样", () => {
  expect(next("2027-01-01", "workday", "2027-01-01")).toBe("2027-01-04");
  expect(next("2027-01-31", "month", "2027-01-31")).toBe("2027-02-28");
  expect(next("2027-02-28", "month", "2027-01-31")).toBe("2027-03-31");
});
test("重复的做完一次就走到下一次，错过的不攒着", () => {
  const pill = make("药", { day: "2026-12-20", time: 540, repeat: "day" });
  const today = current(pill, "2026-12-28");
  expect(today.day).toBe("2026-12-28");
  expect(finish(today, 9).map((t) => [t.id, t.day, t.repeat, t.done])).toEqual([["药", "2026-12-29", "day", null], ["药@2026-12-28", "2026-12-28", "", 9]]);
  expect(current(make("周", { day: "2026-12-25", repeat: "week" }), "2026-12-28").day).toBe("2026-12-25");
});
test("只提醒定了时间的，提醒过的、过了一天的不再说", () => {
  const at = momentOf("2026-12-28", 630) + 120_000;
  const list = [make("到", { day: "2026-12-28", time: 630 }), make("没到", { day: "2026-12-28", time: 700 }), make("没定时间", { day: "2026-12-28" }), make("说过", { day: "2026-12-28", time: 630, told: "2026-12-28 630" }), make("太久", { day: "2026-12-26", time: 630 }), make("做完", { day: "2026-12-28", time: 630, done: 1 })];
  expect(due(list, at).map((d) => [d.todo.id, d.late])).toEqual([["到", 2]]);
});
test("时间轴从过期排到做完，现在插在今天中间", () => {
  const list = [make("以后", { day: "2027-01-03" }), make("晚", { day: "2026-12-28", time: 900 }), make("随时", { day: "2026-12-28" }), make("早", { day: "2026-12-28", time: 540 }), make("过期", { day: "2026-12-20" }), make("没定"), make("明天", { day: "2026-12-29" }), ...Array.from({ length: 7 }, (_, i) => make(`完${i}`, { done: i }))];
  const ids = (l: Todo[]) => lay(l, "2026-12-28", "2026-12-29", 630).map((r) => (r.kind === "head" ? `[${r.group}]` : r.id));
  expect(ids(list)).toEqual(["[late]", "过期", "[today]", "随时", "早", "now", "晚", "[tomorrow]", "明天", "[later]", "以后", "[none]", "没定", "[done]", "完6", "完5", "完4", "完3", "完2", "more"]);
  expect(ids([])).toEqual(["[today]", "free"]);
});

test("记一件、在首页打勾、再点一下回来；中文日期不变成英文", async () => {
  const put: { key: string; value?: { title: string; done: number | null; day: string }; deleted?: boolean }[][] = [];
  const cards: { rows: { id: string; title: string }[] }[] = [];
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "ui.set", "ui.toast", "sync.follow", "notify.show"].map((name) => [name, null]));
  const app = await open("./App.tsx", { locale: "zh-CN", host: { params: { chinese: true }, handlers: {
    ...quiet, "db.run": (steps: unknown) => (steps as unknown[]).map(() => []), "sync.put": (d: unknown) => { put.push((d as { items: (typeof put)[number] }).items); return null; }, "widget.set": (d: unknown) => { cards.push(d as (typeof cards)[number]); return null; },
  } as never } });
  await app.host.send("run", { command: "new", input: null });
  await app.host.send("query", { text: "3月5日 上午九点 体检" });
  expect(app.texts().some((t) => /3月5日/.test(t))).toBe(true);
  await app.host.send("query", { text: "每天 体检" });
  await app.host.send("key", { key: "enter" });
  const id = cards.at(-1)!.rows[0]!.id;
  expect(put.at(-1)![0]!.value!.title).toBe("体检");
  await app.host.send("widget", { id });
  const done = put.at(-1)!;
  expect(done.map((i) => i.value!.done === null)).toEqual([true, false]);
  await app.host.send("widget", { id: done[1]!.key });
  expect(put.at(-1)!.map((i) => [i.key, i.deleted ?? false])).toEqual([[id, false], [done[1]!.key, true]]);
  expect(put.at(-1)![0]!.value!.day).toBe(done[1]!.value!.day);
});

test("提前提醒，早上说一遍，清掉旧的", () => {
  const make = (id: string, more: Partial<Todo>): Todo => ({ id, title: id, day: null, time: null, repeat: "", first: null, note: null, noteTitle: "", done: null, made: 0, changed: 0, told: null, ...LATER, ...more });
  const at = momentOf("2026-12-28", 600);
  const one = make("会", { day: "2026-12-28", time: 600 });
  const lates = (todo: Todo, minutes: number, ahead: number) => due([todo], at + minutes * 60_000, ahead).map((d) => d.late);
  expect([lates(one, -11, 10), lates(one, -10, 10), lates(one, 3, 10), lates(one, -1, 0)]).toEqual([[], [-10], [3], []]);
  // 还剩 5 分钟时才写的，不马上响，到点再响
  const hurry = { ...one, changed: at - 5 * 60_000 };
  expect([lates(hurry, -4, 10), lates(hurry, 0, 10)]).toEqual([[], [0]]);
  const all = [one, make("买菜", { day: "2026-12-28" }), make("旧", { day: "2026-12-20", time: 5 }), make("以后", { day: "2026-12-30" }), make("没定", {}), make("做完", { day: "2026-12-28", done: at })];
  expect(untimed(all, "2026-12-28").map((t) => t.id)).toEqual(["旧", "买菜"]);
  expect([stale(all, at + 31 * 86_400_000, 30), stale(all, at + 29 * 86_400_000, 30)]).toEqual([["做完"], []]);
});

test("推迟：重复的只挪这一次，小步骤下一次从头做", () => {
  const steps = JSON.stringify([{ title: "列数据", done: true }]);
  const week = make("报", { day: "2026-12-28", time: 630, repeat: "week", steps });
  expect(postpone(week, "2026-12-28", 1200).map((t) => [t.id, t.day, t.time, t.repeat, t.first, smallOf(t)[0]!.done])).toEqual([["报", "2027-01-04", 630, "week", "2026-12-28", false], ["报@2026-12-28", "2026-12-28", 1200, "", "2026-12-28", true]]);
  expect(postpone(make("一次", { day: "2026-12-28", time: 630 }), "2026-12-29", 630).map((t) => [t.id, t.day, t.first])).toEqual([["一次", "2026-12-29", "2026-12-29"]]);
  const one = make("会", { day: "2026-12-28", time: 630 });
  const at = (h: number, m: number) => delays(one, new Date(2026, 11, 28, h, m).getTime()).map((d) => [d.id, d.day, d.time]);
  expect(at(10, 31)).toEqual([["soon", "2026-12-28", 641], ["tonight", "2026-12-28", 1200], ["tomorrow", "2026-12-29", 630]]);
  expect(at(23, 55)).toEqual([["soon", "2026-12-29", 5], ["tomorrow", "2026-12-29", 630]]);
});
test("收进来：文件一个一件，网址记网站，长文字第一行当标题", () => {
  const page = { source: "https://a.com/x", name: "一篇文章" };
  expect(sorted({ files: ["/tmp/甲.pdf", "/tmp/乙.png"] }, null).map((t) => [t.title, t.source])).toEqual([["甲.pdf", "/tmp/甲.pdf"], ["乙.png", "/tmp/乙.png"]]);
  const [link] = sorted({ text: " https://www.b.com/y " }, page);
  expect([link!.title, link!.sourceName, isLink(link!)]).toEqual(["https://www.b.com/y", "b.com", true]);
  const [text] = sorted({ text: "第一行\n第二行" }, page);
  expect([text!.title, text!.memo, text!.sourceName, isLink(text!)]).toEqual(["第一行", "第一行\n第二行", "一篇文章", false]);
  expect(sorted({ text: "  " }, page)).toEqual([]);
});
test("清单照排的顺序，别处建的接在后面；有清单或日子的不在收件箱", () => {
  const all = [make("a", { list: "工作" }), make("b", { list: "家" }), make("c"), make("d", { day: "2026-12-28" })];
  expect([listsOf(["家", "空的"], all), all.filter(inInbox).map((t) => t.id)]).toEqual([["家", "空的", "工作"], ["c"]]);
});

/** 假的 Atlas，数据库会真的记住写进去的。 */
async function shown(more: object = {}, settings: object = {}, first: Todo[] = []) {
  const table = new Map<string, Record<string, unknown>>(first.map((t) => [t.id, { ...t }]));
  const did: { name: string; data: any }[] = [];
  const note = (name: string, back: unknown = null) => (data: unknown) => { did.push({ name, data }); return back; };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 920, height: 760, host: { params: { chinese: true }, handlers: {
    ...Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.toast", "ui.window", "ui.open", "ui.key", "sync.follow", "sync.put", "sync.done", "widget.set", "notify.show"].map((name) => [name, note(name)])),
    "settings.all": { ahead: "0", morning: "off", keep: "all", source: "app", reminders: false, ...settings }, "settings.list": [], "commands.hotkeyList": [], "tools.can": [],
    "db.run": (all: unknown) => (all as { sql: string; params?: any[] }[]).map(({ sql, params = [] }) => {
      if (sql.startsWith("INSERT OR REPLACE INTO todos")) { const names = /\(([^)]+)\) VALUES/.exec(sql)![1]!.split(", "); table.set(params[0], Object.fromEntries(names.map((name, i) => [name, params[i]]))); }
      if (sql.startsWith("DELETE FROM todos")) table.delete(params[0]);
      return sql.startsWith("SELECT * FROM todos") ? [...table.values()] : [];
    }) as never,
    "program.run": note("program.run", { code: 0, out: JSON.stringify({ source: "app:com.apple.Notes", name: "备忘录" }), err: "" }), "program.start": note("program.start", 1), "program.write": note("program.write", true), "program.stop": note("program.stop"),
    ...more,
  } as never } } as never);
  await app.wait(80);
  const run = async (command: string, input: object | null = null) => { await app.host.send("run", { command, input } as never); await app.wait(60); };
  return { app, did, table, run };
}
test("收件箱：选中的收进来，带着来源，不收两遍；没开提醒事项就不启动它的程序", async () => {
  const { did, table, run } = await shown({ "selection.current": { text: "看看这个方案" } });
  await run("inbox");
  await run("inbox");
  expect([...table.values()].map((t) => [t.title, t.day, t.source, t.sourceName])).toEqual([["看看这个方案", null, "app:com.apple.Notes", "备忘录"]]);
  expect(did.some((d) => d.name === "program.start")).toBe(false);
});
test("旧版本同步来的没有新的几项，本机的清单和备注还在", async () => {
  const old = make("1", { title: "交周报", list: "工作", memo: "带上图", made: 5 });
  let waiting: object[] = [];
  const { did, table, app } = await shown({ "sync.pull": () => waiting.splice(0), "sync.applied": null }, {}, [old]);
  const { id: _, changed: __, told: ___, list: ____, memo: _____, steps: ______, source: _______, sourceName: ________, ...plain } = old;
  expect(did.some((d) => d.name === "sync.follow")).toBe(true);
  waiting = [{ key: "1", at: 9, value: { ...plain, title: "交周报给老王" } }, { key: "2", at: 9, value: { ...plain, title: "新的" } }];
  await app.host.send("sync.changed", null as never);
  await app.wait(60);
  expect([...table.values()].map((t) => [t.title, t.list, t.memo])).toEqual([["交周报给老王", "工作", "带上图"], ["新的", "", ""]]);
});
test("大窗口：建清单、往里加、拆小步骤、推迟", async () => {
  const day = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
  const { app, table, run } = await shown({}, {}, [make("会", { title: "评审", day, time: 0, repeat: "day" })]);
  await run("desk");
  await app.press("role:button[新建清单]");
  await app.type("label:清单的名字", "工作");
  await app.submit("label:清单的名字");
  await app.wait(60);
  await app.type("label:记一件事", "写方案");
  await app.submit("label:记一件事");
  await app.wait(60);
  const plan = () => [...table.values()].find((t) => t.title === "写方案")!;
  expect(plan().list).toBe("工作");
  await app.press("role:button[改“写方案”]");
  await app.type("label:加一个小步骤", "- 找数据\n2. 画图");
  await app.submit("label:加一个小步骤");
  await app.wait(60);
  expect(JSON.parse(plan().steps as string)).toEqual([{ title: "找数据", done: false }, { title: "画图", done: false }]);
  await app.press("role:tab[时间轴]");
  await app.press("role:button[改“评审”]");
  await app.press("role:button[明天 00:00]");
  await app.wait(60);
  expect([...table.values()].filter((t) => t.title === "评审").map((t) => [t.id === "会", t.repeat])).toEqual([[true, "day"], [false, ""]]);
});
test("提醒事项：开着才启动，列在时间轴里，打勾告诉它", async () => {
  const { app, did, run } = await shown({}, { reminders: true });
  expect(did.filter((d) => d.name === "program.start").map((d) => d.data.name)).toEqual(["reminders"]);
  const tell = (m: object) => app.host.send("program.line", { id: 1, line: JSON.stringify(m) } as never);
  await tell({ allowed: true, asked: true });
  await tell({ items: [{ id: "x", title: "买牛奶", list: "家里", color: "#888888", notes: "", made: 1 }] });
  await run("desk");
  expect(app.shows("买牛奶")).toBe(true);
  const press = app.press("role:checkbox[买牛奶]");
  await app.wait(40);
  const sent = JSON.parse(did.filter((d) => d.name === "program.write").at(-1)!.data.text);
  expect([sent.tick, sent.done]).toEqual(["x", true]);
  await tell({ ticked: sent.n });
  await tell({ items: [] });
  await press;
  await app.wait(60);
  expect(app.shows("买牛奶")).toBe(true); // 留着好反悔
});
