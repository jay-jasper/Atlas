import { expect, open, test } from "nsh/test";
import { current, due, finish, lay, momentOf, stale, type Todo, untimed } from "./plan";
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

const make = (id: string, more: Partial<Todo> = {}): Todo => ({ id, title: id, day: null, time: null, repeat: "", first: more.day ?? null, note: null, noteTitle: "", done: null, made: 0, changed: 0, told: null, ...more });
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
  const make = (id: string, more: Partial<Todo>): Todo => ({ id, title: id, day: null, time: null, repeat: "", first: null, note: null, noteTitle: "", done: null, made: 0, changed: 0, told: null, ...more });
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
