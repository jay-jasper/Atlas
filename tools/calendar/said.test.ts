import { expect, test } from "nsh/test";
import { settle } from "./said";

/** 周一上午十点半。 */
const now = new Date(2026, 11, 28, 10, 30).getTime();
const day = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime();
const all = { start: day(28), end: day(28), allDay: true, repeat: "" } as const;
const two = (n: number) => String(n).padStart(2, "0");
const get = (words: string, base: Parameters<typeof settle>[1] = all) => {
  const e = settle(words, base, now);
  const d = new Date(e.start);
  return [e.title, `${d.getMonth() + 1}-${d.getDate()}${e.allDay ? "" : ` ${d.getHours()}:${two(d.getMinutes())}`}`, (e.end - e.start) / 60_000, e.repeat];
};
const cases = (list: [string, ...unknown[]][]) => { for (const [words, ...want] of list) expect([words, ...get(words)]).toEqual([words, ...want]); };

test("重复的真的重复，几天后认得出", () => cases([
  ["每周一早上9点 站会", "站会", "1-4 9:00", 60, "week"],
  ["三天后 体检", "体检", "12-31", 0, ""],
  ["每个工作日 9点半 站会 15分钟", "站会", "12-29 9:30", 15, "workday"],
  ["每年3月5日 妈妈生日", "妈妈生日", "3-5", 0, "year"],
  ["every friday 4pm report", "report", "1-1 16:00", 60, "week"],
]));
test("起止和多长", () => cases([
  ["明天下午3点开会 半小时", "开会", "12-29 15:00", 30, ""],
  ["1月5日 14:00-15:30 复盘", "复盘", "1-5 14:00", 90, ""],
  ["lunch with Sam tomorrow at 1pm", "lunch with Sam", "12-29 13:00", 60, ""],
  ["周五交报告", "交报告", "1-1", 0, ""],
  ["评审 下周三 10:30 1.5小时", "评审", "1-6 10:30", 90, ""],
  ["没有时间", "没有时间", "12-28", 0, ""],
  ["明天下午三点到五点半 评审", "评审", "12-29 15:00", 150, ""],
  ["今晚10点到12点 看球", "看球", "12-28 22:00", 120, ""],
  ["周三 22:00-6:00 值班", "值班", "12-30 22:00", 480, ""],
  ["明天上午十一点到下午两点 参观", "参观", "12-29 11:00", 180, ""],
  ["sync tomorrow 11-1pm", "sync", "12-29 11:00", 120, ""],
  ["design review fri 2-3:30pm", "design review", "1-1 14:00", 90, ""],
  ["call tomorrow 3pm for 45 min", "call", "12-29 15:00", 45, ""],
  ["明天3点 一个半小时 面试", "面试", "12-29 15:00", 90, ""],
  ["明天3点 提前10分钟到", "提前10分钟到", "12-29 15:00", 60, ""],
  ["半小时后 站会", "站会", "12-28 11:00", 60, ""],
]));
test("只说一半的，另一半照正看着的那格", () => {
  const slot = { start: day(30, 14), end: day(30, 15), allDay: false, repeat: "" } as const;
  expect(get("评审", slot)).toEqual(["评审", "12-30 14:00", 60, ""]);
  expect(get("4点 评审", slot)).toEqual(["评审", "12-30 16:00", 60, ""]);
  expect(get("明天 评审", slot)).toEqual(["评审", "12-29 14:00", 60, ""]);
  expect(get("9点 评审")).toEqual(["评审", "12-29 9:00", 60, ""]);
});
