import { expect, test } from "nsh/test";
import { barOf, menuOf, upcoming, due, joinable, keyOf, type Showing } from "./flow";

const MIN = 60_000;
/** 周一上午十点。 */
const ten = new Date(2026, 11, 28, 10).getTime();
const make = (title: string, from: number, to: number, link?: string) => ({ id: title, title, start: ten + from * MIN, end: ten + to * MIN, allDay: false, link });
const names = (all: { title: string }[]) => all.map((e) => e.title);

test("挨着的、同时开始的，每场都提醒一次", () => {
  for (const gap of [0, 5, 8, 15]) {
    const all = [make("一", 0, 30), make("二", gap, gap + 30)];
    const told = new Set<string>();
    const said: string[] = [];
    for (let now = ten - 20 * MIN; now < ten + 30 * MIN; now += 15_000) for (const e of due(all, now, 5 * MIN, told)) { told.add(keyOf(e)); said.push(e.title); }
    expect([gap, ...said]).toEqual([gap, "一", "二"]);
  }
});
test("迟到了还进正在开的那场；两场同时开就都列出来", () => {
  const all = [make("评审", 0, 60, "https://a"), make("周会", 90, 120, "https://b")];
  expect(names(joinable(all, ten + 15 * MIN))).toEqual(["评审"]);
  expect(names(joinable(all, ten + 85 * MIN))).toEqual(["周会"]);
  expect(names(joinable([make("没链接", 0, 60), ...all], ten + 5 * MIN))).toEqual(["评审"]);
  expect(names(joinable([...all, make("插进来的", 10, 40, "https://c")], ten + 15 * MIN))).toEqual(["评审", "插进来的"]);
});
test("菜单栏写什么：时间在前，快开始变红，正在开写还剩多久", () => {
  const all = [make("评审", 0, 60, "https://a"), make("一个名字特别特别长的周会", 70, 100)];
  const at = (minutes: number, more: Partial<Showing> = {}) => { const { parts, alert } = barOf(all, ten + minutes * MIN, { how: "next", plain: false, allowed: true, ...more }); return [...parts!.map((p) => ("symbol" in p ? p.symbol : "text" in p ? p.text : "")), ...(alert ? ["红"] : [])]; };
  expect(at(-90)).toEqual(["28.calendar"]);
  expect(at(-90, { how: "always" })).toEqual(["28.calendar", "10:00 评审"]);
  expect(at(-24 * 60, { how: "always" })).toEqual(["27.calendar", "明天 10:00 评审"]);
  expect(at(-23)).toEqual(["28.calendar", "23 分 评审"]);
  expect(at(-23, { plain: true })).toEqual(["28.calendar", "23 分"]);
  expect(at(-23, { how: "date" })).toEqual(["28.calendar"]);
  expect(at(-1)).toEqual(["video.fill", "评审 现在", "红"]);
  expect(at(1.5)).toEqual(["video.fill", "评审 现在", "红"]);
  expect(at(48)).toEqual(["28.calendar", "评审 剩 12 分"]);
  expect(at(-1, { allowed: false })).toEqual(["28.calendar"]);
  // 下一场进了十分钟就让给它；没有链接的不变红；标题最多八个汉字
  expect(at(60)).toEqual(["28.calendar", "10 分 一个名字特别特别…"]);
  expect(at(70)).toEqual(["28.calendar", "一个名字特别特别… 剩 30 分"]);
});
test("右键能进的只列快到的，不写标题时也不露名字", () => {
  const all = [make("评审", 0, 60, "https://a"), make("晚上的会", 600, 660, "https://b")];
  const items = (minutes: number, plain = false) => menuOf(all, ten + minutes * MIN, plain).flatMap((i) => (typeof i === "object" && i.id && !["new", "plain"].includes(i.id) ? [i.title] : []));
  expect([items(-20), items(20), items(100), items(-20, true)]).toEqual([["加入“评审”", "复制会议链接"], ["加入“评审”", "复制会议链接"], [], ["加入会议", "复制会议链接"]]);
  // 每一项都有图标；没有会的时候不多出分隔线
  for (const minutes of [-20, 100]) expect(menuOf(all, ten + minutes * MIN, false).every((i) => i === "-" || (typeof i === "object" && Boolean(i.symbol)))).toBe(true);
  expect(menuOf([], ten, false)[0]).not.toBe("-");
  expect(menuOf([], ten, true).find((i) => typeof i === "object" && i.id === "plain")).toEqual({ id: "plain", title: "菜单栏不显示标题", symbol: "eye.slash", on: true });
});
test("接下来：一小时内的最多三场，没有就写再往后最近的一场", () => {
  const all = [make("一", -10, 20), make("二", 10, 40), make("三", 30, 60), make("四", 50, 80), make("晚", 600, 660)];
  expect([names(upcoming(all, ten)), names(upcoming(all, ten + 200 * MIN)), names(upcoming([], ten))]).toEqual([["一", "二", "三"], ["晚"], []]);
});
