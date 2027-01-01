import { expect, open, test } from "nsh/test";
import { barNow, menuOf } from "./bar";
import { eventText } from "./tell";
import { current, delays, dropAt, due, nudge, type Row, timeBetween, understand, finish, inInbox, LATER, lay, listsOf, momentOf, postpone, smallOf, stale, type Todo, untimed } from "./plan";
import { isLink, sorted } from "./source";
import { next, read, readEvent } from "../shared/when";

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
test("重复频率", () => all([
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
  expect(ids(list)).toEqual(["[late]", "过期", "[today]", "随时", "早", "now", "gap 晚", "晚", "[tomorrow]", "明天", "[later]", "以后", "[none]", "没定", "[done]", "完6", "完5", "完4", "完3", "完2", "more"]);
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
    "apps.running": note("apps.running", [{ pid: 1, id: "com.apple.finder", name: "访达", front: false }, { pid: 2, id: "com.apple.Notes", name: "备忘录", front: true }]), "files.remember": note("files.remember"), "job.stop": note("job.stop"),
    "reminders.onChanged": note("reminders.onChanged"), "reminders.left": [], "reminders.save": note("reminders.save", { undo: "u", id: "" }),
    "calendar.onChanged": note("calendar.onChanged"), "calendar.access": { allowed: false, asked: false, round: "1" }, "calendar.allow": note("calendar.allow", true), "calendar.between": [],
    ...more,
  } as never } } as never);
  await app.wait(80);
  const run = async (command: string, input: object | null = null) => { await app.host.send("run", { command, input } as never); await app.wait(60); };
  return { app, did, table, run };
}
test("收件箱：选中的收进来，带着来源，不收两遍；没开提醒事项就不去听", async () => {
  const { did, table, run } = await shown({ "selection.current": { text: "看看这个方案" } });
  await run("inbox");
  await run("inbox");
  expect([...table.values()].map((t) => [t.title, t.day, t.source, t.sourceName])).toEqual([["看看这个方案", null, "app:com.apple.Notes", "备忘录"]]);
  expect(did.some((d) => d.name.endsWith(".onChanged"))).toBe(false);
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
  await app.type("label:清单名称", "工作");
  await app.submit("label:清单名称");
  await app.wait(60);
  await app.type("label:添加待办", "写方案");
  await app.submit("label:添加待办");
  await app.wait(60);
  const plan = () => [...table.values()].find((t) => t.title === "写方案")!;
  expect(plan().list).toBe("工作");
  await app.press("role:button[编辑“写方案”]");
  await app.press("role:button[步骤]");
  await app.type("label:添加步骤", "- 找数据\n2. 画图");
  await app.submit("label:添加步骤");
  await app.wait(60);
  expect(JSON.parse(plan().steps as string)).toEqual([{ title: "找数据", done: false }, { title: "画图", done: false }]);
  await app.press("role:tab[时间轴]");
  await app.press("role:button[编辑“评审”]");
  await app.press("role:button[明天 00:00]");
  await app.wait(60);
  expect([...table.values()].filter((t) => t.title === "评审").map((t) => [t.id === "会", t.repeat])).toEqual([[true, "day"], [false, ""]]);
});
/** 听的那件事说一句。 */
const hear = async ({ app, did }: Awaited<ReturnType<typeof shown>>, name: string, what: object) => { await app.host.send("job", { id: did.filter((d) => d.name === name).at(-1)!.data.job, what: { say: what } } as never); await app.wait(60); };
test("提醒事项：开着才听，列在时间轴里，打勾告诉它；变了会重读", async () => {
  let left: object[] = [{ id: "x", title: "买牛奶", list: "家里", listId: "l", color: "#888888", notes: "", made: 1 }];
  const all = await shown({ "reminders.left": () => left }, { reminders: true });
  const { app, did, run } = all;
  expect(did.filter((d) => d.name.endsWith(".onChanged")).map((d) => d.name)).toEqual(["reminders.onChanged"]);
  await hear(all, "reminders.onChanged", { allowed: true, asked: true, round: "1" });
  await run("desk");
  expect(app.shows("买牛奶")).toBe(true);
  await app.press("role:checkbox[买牛奶]");
  await app.wait(60);
  expect(did.filter((d) => d.name === "reminders.save").map((d) => d.data)).toEqual([{ set: { done: true }, id: "x" }]);
  left = [];
  await hear(all, "reminders.onChanged", { allowed: true, asked: true, round: "1" });
  expect(app.shows("买牛奶")).toBe(true); // 留着好反悔
});
test("收进来的文件：让 Atlas 记着，重开也能点开；双击会运行的只给看在哪", async () => {
  const { app, did, run } = await shown({ "files.info": (d: unknown) => { const [path] = (d as { paths: string[] }).paths; if (path === "/别的电脑/b.pdf") throw new Error("denied:files"); return [{ path, name: "a.pdf" }]; }, "files.launch": (d: unknown) => { did.push({ name: "files.launch", data: d }); throw new Error("denied:program /x"); }, "files.reveal": () => { did.push({ name: "files.reveal", data: null }); return true; } }, {}, [make("b", { title: "b.pdf", source: "/别的电脑/b.pdf" })]);
  await run("inbox", { files: ["/这里/a.pdf"] });
  expect([did.filter((d) => d.name === "files.remember").map((d) => d.data), did.some((d) => d.name === "apps.running")]).toEqual([[{ paths: ["/这里/a.pdf"] }], false]);
  await run("inbox-list");
  await app.wait(60);
  // 装着打不开的（双击会运行的）就给他看在哪
  await app.host.send("key", { key: "down" } as never);
  await app.host.send("key", { key: "enter" } as never);
  await app.wait(60);
  expect([did.filter((d) => d.name === "files.launch").length, did.some((d) => d.name === "files.reveal")]).toEqual([1, true]);
});

const [MON, TUE] = ["2026-12-28", "2026-12-29"];
const noon = now.getTime();
const laid = (all: Todo[], minute = 630) => lay(all, MON, TUE, minute);
const names = (rows: Row[]) => rows.map((r) => (r.kind === "head" ? `[${r.group} ${r.count}/${r.done}]` : r.id));
test("今天做完的留在原位，过了今天才收走；标题写还剩几件、做完几件", () => {
  const all = [make("过期做完", { day: "2026-12-20", done: noon }), make("早", { day: MON, time: 540, done: noon }), make("晚", { day: MON, time: 900 }), make("没定", { done: noon }), make("昨天做的", { day: MON, done: noon - 86_400_000 })];
  expect(names(laid(all))).toEqual(["[late 0/1]", "过期做完", "[today 1/1]", "早", "now", "gap 晚", "晚", "[none 0/1]", "没定", "[done 0/1]", "昨天做的"]);
  expect(names(lay(all, TUE, "2026-12-30", 0)).at(-1)).toBe("昨天做的");
  // 重复的做完一次，这一次留在今天，下一次去明天
  const [next, once] = finish(make("药", { day: MON, time: 540, repeat: "day" }), noon);
  expect(names(laid([next!, once!]))).toEqual(["[today 0/1]", "药@2026-12-28", "now", "[tomorrow 1/0]", "药"]);
});
test("空多久：正在做的算进去，不到一小时不说", () => {
  const gaps = (all: Todo[]) => laid(all).flatMap((r) => (r.kind === "gap" ? [[r.from, r.to]] : []));
  expect(gaps([make("在做", { day: MON, time: 600, minutes: 90 }), make("下午", { day: MON, time: 900, minutes: 60 }), make("紧跟", { day: MON, time: 1000 }), make("晚上", { day: MON, time: 1200 })])).toEqual([[690, 900], [1000, 1200]]);
  expect(laid([make("a", { day: MON, time: 660 })]).some((r) => r.kind === "gap")).toBe(false);
});
test("拖到两件中间给个几点，拖到没定几点的中间换先后，拖到日子上只改天", () => {
  expect([timeBetween(900, 1080, 630), timeBetween(null, 900, 630), timeBetween(630, null, 630), timeBetween(null, 660, 630), timeBetween(900, 910, 630), timeBetween(1430, null, 0)]).toEqual([990, 840, 690, 645, 905, 1425]);
  const all = [make("甲", { day: MON, made: 1000 }), make("乙", { day: MON, made: 2000 }), make("三点", { day: MON, time: 900, minutes: 60 }), make("六点", { day: MON, time: 1080 }), make("明", { day: TUE, time: 600 }), make("空", { made: 5000 }), make("过", { day: "2026-12-20" })];
  const rows = laid(all);
  const drop = (id: string, row: string, below: boolean) => dropAt(rows, rows.findIndex((r) => r.id === row), below, all.find((t) => t.id === id)!, MON, 630);
  expect(drop("过", "三点", true)).toEqual({ day: MON, time: 1020 });
  expect(drop("过", "gap 六点", true)).toEqual({ day: MON, time: 1020 });
  expect(drop("过", "head tomorrow 2026-12-29", true)).toEqual({ day: TUE });
  expect(drop("过", "乙", false)).toEqual({ day: MON, time: null, rank: 1500 });
  expect(drop("乙", "甲", false)).toEqual({ day: MON, time: null, rank: 0 });
  expect(drop("过", "head none ", true)).toEqual({ day: null, time: null });
  expect([drop("甲", "过", true), drop("甲", "甲", true)]).toEqual([null, null]);
  // 同一件事用键盘也做得到
  expect([nudge(rows, "乙", -1, MON), nudge(rows, "三点", 1, MON), nudge(rows, "甲", -1, MON)]).toEqual([{ day: MON, time: null, rank: 0 }, { day: MON, time: 915 }, null]);
});
test("收件箱新的在上，拖到最上面就是最新", () => {
  const rows = [...laid([make("老", { made: 1000 }), make("中", { made: 2000 }), make("新", { made: 3000 })]).filter((r) => r.kind === "todo")].reverse();
  const one = make("x", { made: 1500 });
  expect([dropAt(rows, 0, false, one, MON, 0)!.rank, dropAt(rows, 1, false, one, MON, 0)!.rank, dropAt(rows, 2, true, one, MON, 0)!.rank]).toEqual([4000, 2500, 0]);
});
test("一句话里认得出做多久；每年的当成字；交给日历的一句认得回来", () => {
  const get = (text: string) => { const s = understand(text, now); return [s.title, s.day, s.time, s.minutes, s.repeat]; };
  expect([get("明天下午三点 交周报 1小时"), get("明天3点到5点 开会"), get("每年3月5日 妈妈生日")]).toEqual([["交周报", TUE, 900, 60, ""], ["开会", TUE, 900, 120, ""], ["每年 妈妈生日", "2027-03-05", null, null, ""]]);
  for (const [day, time, minutes] of [[TUE, 900, 45], [MON, 540, null], ["2028-05-01", null, null], ["2026-12-01", 600, 30], [TUE, 60, null]] as const) {
    const back = readEvent(eventText({ title: "交周报", day, time, minutes }, now), now);
    expect([back.title, back.day, back.time, back.minutes]).toEqual(["交周报", day, time, time === null ? null : (minutes ?? 60)]);
  }
});
test("菜单栏：量条是做完多少，数是还剩几件，不写标题；到点变红；每一项都有图标", () => {
  const all = [make("旧的", { day: "2026-12-20" }), make("做完", { day: MON, done: noon }), make("交周报", { day: MON, time: 900 }), make("明天的", { day: TUE })];
  const at = (minute: number) => momentOf(MON, minute);
  expect([barNow(all, MON, at(630)).parts, barNow(all, MON, at(630)).alert, barNow(all, MON, at(630)).tip]).toEqual([[{ ring: 1 / 3 }, { text: "2", wide: "88" }], false, "还剩 2 件，下一件 15:00 交周报"]);
  expect([barNow(all, MON, at(905)).alert, barNow(all, MON, at(965)).alert]).toEqual([true, false]);
  expect(barNow([all[1]!], MON, at(630)).parts).toEqual([{ symbol: "checkmark.circle" }]);
  expect(barNow([], MON, at(630)).parts).toBe(undefined);
  const ids = (minute: number, list = all) => menuOf(list, MON, at(minute)).map((i) => (typeof i === "string" ? i : (i.command ?? i.id)));
  expect(ids(630)).toEqual(["new", "inbox", "-", "done 交周报", "late", "-", "desk", "inbox-list"]);
  expect(ids(905)).toEqual(["new", "inbox", "-", "done 交周报", "later 交周报", "late", "-", "desk", "inbox-list"]);
  expect(ids(630, [])).toEqual(["new", "inbox", "-", "desk", "inbox-list"]);
  expect(menuOf(all, MON, at(905)).every((i) => i === "-" || (typeof i === "object" && Boolean(i.symbol)))).toBe(true);
});

const real = (n = 0) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
type App = Awaited<ReturnType<typeof shown>>["app"];
type Node = NonNullable<ReturnType<App["accessibility"]>>;
const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
/** 键盘选到的是哪件。侧栏当前在哪页不算。 */
const chosen = (app: App) => flat(app.accessibility()).filter((n) => n.selected && n.role !== "tab").map((n) => n.label);
test("全程用键盘：打开时什么都没选，方向键选，空格勾，T、M 改天，⌫ 删，撤销", async () => {
  const { app, table, run } = await shown({}, {}, [make("甲", { day: real(), made: 1 }), make("乙", { day: real(), made: 2 }), make("旧", { day: real(-3) })]);
  await run("desk");
  expect(chosen(app)).toEqual([]);
  const key = async (name: string) => { await app.keyboard.press(name); await app.wait(60); };
  await key("down");
  expect(chosen(app)).toEqual(["编辑“甲”"]);
  await key("space");
  expect([typeof table.get("甲")!.done, app.shows("甲"), chosen(app)]).toEqual(["number", true, ["编辑“甲”"]]);
  await key("down");
  await key("m");
  expect(table.get("乙")!.day).toBe(real(1));
  await key("ctrl+]");
  expect(table.get("乙")!.day).toBe(real(2));
  await key("ctrl+[");
  await key("t");
  expect(table.get("乙")!.day).toBe(real());
  await key("alt+up"); // 上面只有做完的，换不了
  await key("backspace");
  expect(table.has("乙")).toBe(false);
  await key("mod+z");
  expect(table.has("乙")).toBe(true);
  await key("up"); await key("up"); await key("up");
  await key("enter");
  expect(app.shows("role:button[完成]")).toBe(true);
  await key("escape");
  expect(app.shows("role:button[完成]")).toBe(false);
  await key("escape");
  expect(chosen(app)).toEqual([]);
  // 正在打字，字母归输入框
  await app.type("label:添加待办", "tm");
  expect(table.get("旧")!.day).toBe(real(-3));
});
test("打开一件事先只有标题、时候、备注；别的点了才展开，一次一样", async () => {
  const { app, table, run } = await shown({}, {}, [make("甲", { day: real() })]);
  await run("desk");
  await app.press("role:button[编辑“甲”]");
  const parts = () => ["label:时间", "label:添加步骤", "role:radiogroup[重复频率]", "role:button[45 分钟]"].map((x) => app.count(x));
  expect(parts()).toEqual([0, 0, 0, 0]);
  await app.press("role:button[重复]");
  expect(parts()).toEqual([0, 0, 1, 0]);
  await app.press("role:button[时长]");
  expect(parts()).toEqual([0, 0, 0, 1]);
  await app.press("role:button[45 分钟]");
  await app.press("role:button[今天]");
  await app.type("label:时间", "明天下午三点");
  await app.submit("label:时间");
  await app.wait(60);
  expect([table.get("甲")!.minutes, table.get("甲")!.day, table.get("甲")!.time]).toEqual([45, real(1), 900]);
});
test("拖：到日子标题改天，到清单归类，上下换先后；一次撤销一步", async () => {
  const { app, table, run } = await shown({}, {}, [make("甲", { day: real(), made: 1000 }), make("乙", { day: real(), made: 2000 }), make("丙", { day: real(1), made: 3000, list: "工作" })]);
  await run("desk");
  await app.drag("role:button[编辑“丙”]", "今天");
  await app.wait(80);
  expect(table.get("丙")!.day).toBe(real());
  await app.drag("role:button[编辑“甲”]", "role:tab[工作]");
  await app.wait(80);
  expect(table.get("甲")!.list).toBe("工作");
  await app.drag("role:button[编辑“丙”]", { x: 0, y: -100 });
  await app.wait(80);
  expect(table.get("丙")!.rank as number).toBeLessThan(2000);
  await app.press("role:button[撤销]");
  await app.wait(60);
  expect([table.get("丙")!.rank, table.get("甲")!.list]).toEqual([null, "工作"]);
});
test("右键：放进日历交一句话，放进清单、要做多久；过期的一次都挪到今天，撤销一次全回来", async () => {
  const { app, did, table, run } = await shown({ "tools.can": ["atlas.calendar/month"], "tools.open": (d: unknown) => { did.push({ name: "tools.open", data: d }); return true; } }, {}, [make("旧一", { day: real(-3) }), make("旧二", { day: real(-1), repeat: "day" }), make("交周报", { day: real(1), time: 900, list: "工作" }), make("旧三", { day: real(-9) })]);
  await run("desk");
  await app.rightClick("role:button[编辑“交周报”]");
  expect(app.menu()!.map((m) => m.label)).toContain("添加到清单 > 工作");
  await app.chooseMenuItem("添加到日历");
  await app.wait(60);
  const { text } = did.find((d) => d.name === "tools.open")!.data.input;
  expect([readEvent(text).title, readEvent(text).day, readEvent(text).time]).toEqual(["交周报", real(1), 900]);
  await app.rightClick("role:button[编辑“交周报”]");
  await app.chooseMenuItem("时长 > 1.5 小时");
  await app.wait(60);
  expect(table.get("交周报")!.minutes).toBe(90);
  await app.press("role:button[全部移到今天]");
  await app.wait(60);
  expect(["旧一", "旧三"].map((id) => table.get(id)!.day)).toEqual([real(), real()]);
  await app.press("role:button[撤销]");
  await app.wait(60);
  expect(["旧一", "旧三"].map((id) => table.get(id)!.day)).toEqual([real(-3), real(-9)]);
});
test("过期的一件件看：做一件换下一件，看完自己回去", async () => {
  const { app, table, run } = await shown({}, {}, [make("旧一", { day: real(-3) }), make("旧二", { day: real(-2) }), make("旧三", { day: real(-1) })]);
  await run("desk");
  await app.press("role:button[逐个处理]");
  await app.press("role:button[今天做]");
  await app.wait(60);
  await app.keyboard.press("i");
  await app.wait(60);
  expect([table.get("旧一")!.day, table.get("旧二")!.day, app.shows("role:header[旧三]")]).toEqual([real(), null, true]);
  await app.press("role:button[跳过]");
  await app.wait(60);
  expect([app.shows("role:header[今天]"), table.get("旧三")!.day]).toEqual([true, real(-1)]);
});
test("今天没事先拿出收件箱里的；一件也没有给例子，点了只填进输入框", async () => {
  const { app, table, run } = await shown({}, {}, [make("以后看")]);
  await run("desk");
  await app.press("role:button[今天做]");
  await app.wait(60);
  expect(table.get("以后看")!.day).toBe(real());
  const none = await shown();
  await none.run("desk");
  await none.app.press("role:button[明天下午三点 交周报]");
  await none.app.wait(60);
  expect([none.table.size, none.app.texts().some((t) => t.includes("按回车添加“交周报”"))]).toEqual([0, true]);
});
test("右边那一栏默认收着，打开那一刻才听、才问；拖上去就定了几点和多久，不写日历", async () => {
  const at = new Date().setHours(12, 0, 0, 0);
  const all = await shown({ "calendar.between": [{ id: "e", title: "评审", start: at, end: at + 3_600_000, allDay: false, color: "#2f7de1" }] }, {}, [make("甲", { day: real(1) })]);
  const { app, did, table, run } = all;
  await run("desk");
  const calls = () => did.filter((d) => d.name.startsWith("calendar.")).map((d) => d.name);
  expect(calls()).toEqual([]);
  await app.press("role:button[显示今天的日程]");
  await app.wait(100);
  expect(calls()).toEqual(["calendar.onChanged", "calendar.allow"]);
  await hear(all, "calendar.onChanged", { allowed: true, asked: true, round: "1" });
  expect(app.shows("评审")).toBe(true);
  await app.drag("role:button[编辑“甲”]", "id:day");
  await app.wait(80);
  const one = table.get("甲")!;
  expect([one.day, typeof one.time, (one.time as number) % 15, one.minutes, calls().length]).toEqual([real(), "number", 0, 30, 2]);
});
test("菜单栏小窗：打开时没有选中的，写一句没说哪天就是今天，点圆圈就勾", async () => {
  const { app, table } = await shown({}, {}, [make("甲", { day: real() }), make("以后", { day: real(5) })]);
  await app.host.send("look", { chinese: true, bar: true } as never);
  await app.host.send("bar", { icon: { x: 900, y: 0, width: 60, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } } as never);
  await app.wait(80);
  expect([app.shows("甲"), app.shows("以后"), chosen(app)]).toEqual([true, false, []]);
  await app.type("label:添加今天的待办", "取快递");
  await app.submit("label:添加今天的待办");
  await app.wait(60);
  expect([...table.values()].find((t) => t.title === "取快递")!.day).toBe(real());
  await app.press("role:checkbox[甲]");
  await app.wait(60);
  expect(typeof table.get("甲")!.done).toBe("number");
});
test("以前建的表：只补少的几项；重复的拖走只挪这一次", async () => {
  const sql: string[] = [];
  const had = ["id", "title", "day", "time", "repeat", "first", "note", "noteTitle", "done", "made", "changed", "told", "list", "memo", "steps", "source", "sourceName"];
  await shown({ "db.run": (all: unknown) => (all as { sql: string }[]).map((one) => { sql.push(one.sql); return one.sql.startsWith("PRAGMA") ? had.map((name) => ({ name })) : []; }) });
  expect(sql.filter((one) => one.startsWith("ALTER"))).toEqual(["ALTER TABLE todos ADD COLUMN minutes REAL", "ALTER TABLE todos ADD COLUMN rank REAL"]);
  const { app, table, run } = await shown({}, {}, [make("周报", { day: real(), repeat: "week" }), make("别的", { day: real(1) })]);
  await run("desk");
  await app.drag("role:button[编辑“周报”]", "明天");
  await app.wait(80);
  expect([...table.values()].filter((t) => t.title === "周报").map((t) => [t.day, t.repeat]).sort()).toEqual([[real(1), ""], [real(7), "week"]].sort());
});
test("在一个清单里，“都挪到今天”只挪这个清单的", async () => {
  const { app, table, run } = await shown({}, {}, [make("工作的", { day: real(-2), list: "工作" }), make("家里的", { day: real(-2), list: "家" })]);
  await run("desk");
  await app.press("role:tab[工作]");
  await app.press("role:button[全部移到今天]");
  await app.wait(60);
  expect(["工作的", "家里的"].map((id) => table.get(id)!.day)).toEqual([real(), real(-2)]);
});
test("拖文件到菜单栏图标：收进收件箱，记着文件在哪", async () => {
  const { app, did, table } = await shown({ "menuBar.set": null, "menuBar.menu": null });
  await app.host.send("barDrop", { files: ["/Users/me/合同.pdf"] } as never);
  await app.wait(80);
  expect([...table.values()].map((t) => [t.title, t.day, t.source])).toEqual([["合同.pdf", null, "/Users/me/合同.pdf"]]);
  expect(did.filter((d) => d.name === "files.remember").map((d) => d.data)).toEqual([{ paths: ["/Users/me/合同.pdf"] }]);
});
