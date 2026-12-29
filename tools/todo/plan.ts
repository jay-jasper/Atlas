// 时间轴怎么排、重复的事轮到哪天。不碰数据库，也不碰界面。
import { dateOf, keyOf, next, plus, type Repeat } from "../shared/when";

export interface Todo {
  id: string;
  title: string;
  /** `2026-12-28`；没定是 `null`。 */
  day: string | null;
  /** 当天第几分钟；没定是 `null`，不提醒。 */
  time: number | null;
  repeat: Repeat;
  /** 用户定的第一天，每月重复要照着它的几号。 */
  first: string | null;
  /** `atlas.notes` 里一条笔记的编号，和关联时它的名字。 */
  note: string | null;
  noteTitle: string;
  done: number | null;
  made: number;
  changed: number;
  /** 本机提醒过的是哪天几点。不同步。 */
  told: string | null;
  /** 放在哪个清单里，写的是清单的名字；没放是空的。 */
  list: string;
  memo: string;
  /** 小步骤，`Small[]` 写成的 JSON；没有是空的。 */
  steps: string;
  /** 从哪收来的：网址、文件在哪，或者 `app:` 加应用编号。 */
  source: string;
  sourceName: string;
}
export interface Small { title: string; done: boolean }
export const smallOf = (todo: Pick<Todo, "steps">): Small[] => (todo.steps ? (JSON.parse(todo.steps) as Small[]) : []);
export const smallText = (all: Small[]) => (all.length ? JSON.stringify(all) : "");
/** 后来加的几项。别的电脑上是旧版本时，同步来的内容里没有它们。 */
export const LATER = { list: "", memo: "", steps: "", source: "", sourceName: "" };
/** 收件箱里的：没定日子，也没放进哪个清单。 */
export const inInbox = (t: Todo) => t.day === null && !t.list;
/** 清单照用户排的顺序，别的电脑上建的接在后面。 */
export const listsOf = (order: string[], todos: Todo[]) => [...new Set([...order, ...todos.map((t) => t.list).filter(Boolean).sort((a, b) => a.localeCompare(b))])];
/** 推迟。重复的只挪这一次，后面的照旧。 */
export function postpone(todo: Todo, day: string, time: number | null): Todo[] {
  if (!todo.repeat || !todo.day) return [{ ...todo, day, time, first: day }];
  return [{ ...todo, day: next(todo.day, todo.repeat, todo.first ?? todo.day), steps: again(todo) }, { ...todo, id: `${todo.id}@${todo.day}`, repeat: "", first: day, day, time }];
}
/** 下一次从头做，小步骤都还没打勾。 */
const again = (todo: Todo) => smallText(smallOf(todo).map((s) => ({ ...s, done: false })));
const EVENING = 20 * 60;
/** 能推迟到什么时候。晚上八点以后就没有“今晚”了。 */
export function delays(todo: Todo, now: number): { id: "soon" | "tonight" | "tomorrow"; day: string; time: number | null }[] {
  const [today, soon] = [keyOf(new Date(now)), new Date(now + 600_000)];
  return [
    { id: "soon", day: keyOf(soon), time: soon.getHours() * 60 + soon.getMinutes() },
    ...(now < momentOf(today, EVENING) ? [{ id: "tonight" as const, day: today, time: EVENING }] : []),
    { id: "tomorrow", day: plus(today, 1), time: todo.time },
  ];
}
export type Group = "late" | "today" | "tomorrow" | "later" | "none" | "done";
export type Row =
  | { id: string; kind: "head"; group: Group; day: string | null; count: number }
  | { id: string; kind: "todo"; group: Group; todo: Todo }
  /** 今天已经走到这里。 */
  | { id: "now"; kind: "now"; group: "today" }
  /** 今天一件也没有。 */
  | { id: "free"; kind: "free"; group: "today" }
  | { id: "more"; kind: "more"; group: "done"; count: number };

export const momentOf = (day: string, time: number) => { const d = dateOf(day); d.setHours(0, time); return d.getTime(); };
/** 重复的事错过几次也只留最近那次，不攒着。 */
export function current(todo: Todo, today: string): Todo {
  if (!todo.repeat || !todo.day || todo.done !== null) return todo;
  let day = todo.day;
  for (let after = next(day, todo.repeat, todo.first ?? day); after <= today; after = next(day, todo.repeat, todo.first ?? day)) day = after;
  return day === todo.day ? todo : { ...todo, day };
}
/** 做完一件。重复的留一条做完的，自己走到下一次。编号里带日期，两台电脑都打了勾也只有一条。 */
export function finish(todo: Todo, now: number): Todo[] {
  if (!todo.repeat || !todo.day) return [{ ...todo, done: now }];
  return [
    { ...todo, day: next(todo.day, todo.repeat, todo.first ?? todo.day), steps: again(todo) },
    { ...todo, id: `${todo.id}@${todo.day}`, repeat: "", first: null, done: now, made: now },
  ];
}
/** 到点了、还没提醒过的。隔了一天以上的不再提醒，时间轴上看得到。`ahead` 是提前几分钟，这时 `late` 是负的；写的时候已经不够提前的，到点再说。 */
export function due(todos: Todo[], now: number, ahead = 0): { todo: Todo; key: string; late: number }[] {
  return todos.flatMap((todo) => {
    if (todo.done !== null || todo.day === null || todo.time === null) return [];
    const [key, moment] = [`${todo.day} ${todo.time}`, momentOf(todo.day, todo.time)];
    const [late, early] = [now - moment, ahead * 60_000];
    return late >= (todo.changed <= moment - early ? -early : 0) && late < 86_400_000 && todo.told !== key ? [{ todo, key, late: Math.floor(late / 60_000) }] : [];
  });
}

/** 早上要说的：今天没写几点的，和过期没做的。写了几点的自己会提醒。 */
export const untimed = (todos: Todo[], today: string) => todos.filter((t) => t.done === null && t.day !== null && (t.day < today || (t.day === today && t.time === null))).sort(order);
/** 做完超过 `days` 天的。 */
export const stale = (todos: Todo[], now: number, days: number) => todos.filter((t) => t.done !== null && now - t.done > days * 86_400_000).map((t) => t.id);

const order = (a: Todo, b: Todo) => (a.day ?? "").localeCompare(b.day ?? "") || (a.time ?? -1) - (b.time ?? -1) || a.made - b.made;
const FEW = 5;
/** 从上往下：过期、今天、明天、以后每天、没定日子、做完的。 */
export function lay(todos: Todo[], today: string, tomorrow: string, minute: number, all = false): Row[] {
  const left = todos.filter((t) => t.done === null).sort(order);
  const rows: Row[] = [];
  const add = (group: Group, day: string | null, list: Todo[]) => {
    if (list.length) rows.push({ id: `head ${group} ${day ?? ""}`, kind: "head", group, day, count: list.length }, ...list.map((todo): Row => ({ id: todo.id, kind: "todo", group, todo })));
  };
  add("late", null, left.filter((t) => t.day !== null && t.day < today));
  const now = left.filter((t) => t.day === today);
  if (now.length) {
    add("today", today, now);
    // 定了时间的才分得出现在前后
    const at = now.findIndex((t) => t.time !== null && t.time > minute);
    if (now.some((t) => t.time !== null)) rows.splice(at < 0 ? rows.length : rows.length - now.length + at, 0, { id: "now", kind: "now", group: "today" });
  } else rows.push({ id: "head today ", kind: "head", group: "today", day: today, count: 0 }, { id: "free", kind: "free", group: "today" });
  add("tomorrow", tomorrow, left.filter((t) => t.day === tomorrow));
  const later = left.filter((t) => t.day !== null && t.day > tomorrow);
  for (const day of new Set(later.map((t) => t.day))) add("later", day, later.filter((t) => t.day === day));
  add("none", null, left.filter((t) => t.day === null));
  const done = todos.filter((t) => t.done !== null).sort((a, b) => b.done! - a.done!);
  add("done", null, all ? done : done.slice(0, FEW));
  if (!all && done.length > FEW) rows.push({ id: "more", kind: "more", group: "done", count: done.length });
  return rows;
}
