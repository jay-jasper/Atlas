// 时间轴怎么排、重复的事轮到哪天。不碰数据库，也不碰界面。
import { dateOf, keyOf, next, plus, read, readEvent, type Repeat, type Said } from "../shared/when";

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
  /** 要做多少分钟；没说是 `null`。 */
  minutes: number | null;
  /** 用户拖过的先后，和 `made` 比；没拖过是 `null`。 */
  rank: number | null;
}
export interface Small { title: string; done: boolean }
export const smallOf = (todo: Pick<Todo, "steps">): Small[] => (todo.steps ? (JSON.parse(todo.steps) as Small[]) : []);
export const smallText = (all: Small[]) => (all.length ? JSON.stringify(all) : "");
/** 后来加的几项。别的电脑上是旧版本时，同步来的内容里没有它们。 */
export const LATER = { list: "", memo: "", steps: "", source: "", sourceName: "", minutes: null as number | null, rank: null as number | null };
/** 一句话里的哪天、几点、多长。每年一次的待办没有，照旧当成字。 */
export function understand(text: string, now: Date): Said & { minutes: number | null } {
  const { dated: _, repeat, ...one } = readEvent(text, now);
  return repeat === "year" ? { ...read(text, now), minutes: null } : { ...one, repeat };
}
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
  /** `count` 是还没做的，`done` 是今天刚做完、还留在原位的。 */
  | { id: string; kind: "head"; group: Group; day: string | null; count: number; done: number }
  | { id: string; kind: "todo"; group: Group; todo: Todo }
  /** 今天已经走到这里。 */
  | { id: "now"; kind: "now"; group: "today" }
  /** 今天一件也没有。 */
  | { id: "free"; kind: "free"; group: "today" }
  /** 两件定时的事中间空着的一段，第几分钟到第几分钟。 */
  | { id: string; kind: "gap"; group: "today"; from: number; to: number }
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

export const rankOf = (t: Pick<Todo, "rank" | "made">) => t.rank ?? t.made;
const order = (a: Todo, b: Todo) => (a.day ?? "").localeCompare(b.day ?? "") || (a.time ?? -1) - (b.time ?? -1) || rankOf(a) - rankOf(b);
const FEW = 5;
/** 空这么久才值得说。 */
const ROOMY = 60;
/** 从上往下：过期、今天、明天、以后每天、没定日子、以前做完的。今天做完的留在原位，过了今天才收走。 */
export function lay(todos: Todo[], today: string, tomorrow: string, minute: number, all = false): Row[] {
  const morning = dateOf(today).getTime();
  const here = todos.filter((t) => t.done === null || t.done >= morning).sort(order);
  const rows: Row[] = [];
  const head = (group: Group, day: string | null, list: Todo[]): Row => ({ id: `head ${group} ${day ?? ""}`, kind: "head", group, day, count: list.filter((t) => t.done === null).length, done: list.filter((t) => t.done !== null).length });
  const add = (group: Group, day: string | null, list: Todo[]) => {
    if (list.length) rows.push(head(group, day, list), ...list.map((todo): Row => ({ id: todo.id, kind: "todo", group, todo })));
  };
  add("late", null, here.filter((t) => t.day !== null && t.day < today));
  const now = here.filter((t) => t.day === today);
  rows.push(head("today", today, now));
  if (!now.length) rows.push({ id: "free", kind: "free", group: "today" });
  /** 忙到第几分钟。 */
  let busy = minute;
  let passed = !now.some((t) => t.time !== null);
  for (const todo of now) {
    if (todo.time !== null && todo.time > minute && !passed) { passed = true; rows.push({ id: "now", kind: "now", group: "today" }); }
    if (todo.time !== null && todo.done === null) {
      if (todo.time > minute && todo.time - busy >= ROOMY) rows.push({ id: `gap ${todo.id}`, kind: "gap", group: "today", from: busy, to: todo.time });
      busy = Math.max(busy, todo.time + (todo.minutes ?? 0));
    }
    rows.push({ id: todo.id, kind: "todo", group: "today", todo });
  }
  if (!passed) rows.push({ id: "now", kind: "now", group: "today" });
  add("tomorrow", tomorrow, here.filter((t) => t.day === tomorrow));
  const later = here.filter((t) => t.day !== null && t.day > tomorrow);
  for (const day of new Set(later.map((t) => t.day))) add("later", day, later.filter((t) => t.day === day));
  add("none", null, here.filter((t) => t.day === null));
  const done = todos.filter((t) => t.done !== null && t.done < morning).sort((a, b) => b.done! - a.done!);
  if (done.length) rows.push({ id: "head done ", kind: "head", group: "done", day: null, count: 0, done: done.length }, ...(all ? done : done.slice(0, FEW)).map((todo): Row => ({ id: todo.id, kind: "todo", group: "done", todo })));
  if (!all && done.length > FEW) rows.push({ id: "more", kind: "more", group: "done", count: done.length });
  return rows;
}

const LAST = 24 * 60 - 15;
const quarter = (minute: number, step = 15) => Math.min(LAST, Math.max(0, Math.round(minute / step) * step));
/** 放在两件定时的事中间，给个几点：两头都有取中间，只有一头就隔一小时。不会排到已经过去的时候。 */
export function timeBetween(before: number | null, after: number | null, minute: number): number {
  const from = Math.max(before ?? 0, minute);
  if (after === null) return quarter(from + 60, 30);
  if (before === null && after - 60 > minute) return quarter(after - 60);
  if (after <= from) return after;
  const middle = (from + after) / 2;
  return after - from < 30 ? Math.round(middle / 5) * 5 : quarter(middle);
}
/** 拖到哪里：放到哪天，几点（`undefined` 是不改），挨着谁。 */
export interface Drop { day: string | null; time?: number | null; rank?: number }
/** 把 `one` 放在第 `at` 行的上半边还是下半边。放不了的是 `null`。 */
export function dropAt(rows: Row[], at: number, below: boolean, one: Todo, today: string, minute: number): Drop | null {
  const row = rows[at];
  if (!row || row.group === "late" || row.group === "done") return null;
  if (row.kind === "gap") return { day: today, time: timeBetween(row.from, row.to, minute) };
  if (row.kind === "now") return { day: today, time: timeBetween(minute, near(rows, at, 1, one)?.time ?? null, minute) };
  if (row.kind !== "todo") return { day: row.kind === "head" ? row.day : today, ...(row.group === "none" ? { time: null } : {}) };
  const day = row.group === "none" ? null : row.todo.day;
  if (row.todo.id === one.id) return null;
  const [above, under] = below ? [row.todo, near(rows, at, 1, one)] : [near(rows, at, -1, one), row.todo];
  // 上下有一件定了几点的，就是要放进钟点里
  if (day !== null && row.todo.time !== null) {
    const before = above && above.time !== null ? above.time + (above.minutes ?? 0) : null;
    return { day, time: timeBetween(before, under?.time ?? null, day === today ? minute : 0) };
  }
  const [a, b] = [above?.time === null ? rankOf(above) : null, under?.time === null ? rankOf(under) : null];
  const far = row.group === "none" && inverted(rows) ? -1000 : 1000;
  return { day, time: null, rank: a === null ? b! - far : b === null ? a + far : (a + b) / 2 };
}
/** 收件箱是新的在上，先后是反的。 */
const inverted = (rows: Row[]) => { const all = rows.flatMap((r) => (r.kind === "todo" && r.group === "none" ? [rankOf(r.todo)] : [])); return all.length > 1 && all[0]! > all.at(-1)!; };
/** 同一组里挨着的那件，跳过正拖着的和做完的。 */
function near(rows: Row[], at: number, step: 1 | -1, one: Todo): Todo | null {
  for (let i = at + step; rows[i] && rows[i]!.kind !== "head"; i += step) {
    const row = rows[i]!;
    if (row.kind === "todo" && row.todo.id !== one.id && row.todo.done === null) return row.todo;
  }
  return null;
}
/** 用键盘往上往下挪一格：没定几点的换先后，定了几点的早一刻、晚一刻。 */
export function nudge(rows: Row[], id: string, step: 1 | -1, today: string): Drop | null {
  const at = rows.findIndex((r) => r.id === id);
  const row = rows[at];
  if (row?.kind !== "todo" || row.group === "late" || row.group === "done" || row.todo.done !== null) return null;
  const { day, time } = row.todo;
  if (time !== null) return { day, time: Math.min(LAST, Math.max(0, time + step * 15)) };
  const other = near(rows, at, step, row.todo);
  return other && other.time === null ? dropAt(rows, rows.findIndex((r) => r.id === other.id), step > 0, row.todo, today, 0) : null;
}

/** 今天做完几件，还剩几件；过期的也要今天做。 */
export function tally(todos: Todo[], today: string): { left: Todo[]; done: number } {
  const morning = dateOf(today).getTime();
  return { left: todos.filter((t) => t.done === null && t.day !== null && t.day <= today).sort(order), done: todos.filter((t) => t.done !== null && t.done >= morning).length };
}
