// 待办存在数据库里。这里管存、撤销、同步，不管界面。
import { db, say, sync, type SyncChange, type SyncItem, type Value } from "atlas-sdk";
import { computed, signal } from "nsh";
import { current, type Drop, finish, LATER, listsOf, momentOf, postpone, type Todo } from "./plan";
import { saved } from "../shared/saved";
import { keyOf, plus, type Said } from "../shared/when";
import { dayText, timeText } from "./words";

const rows = signal<Todo[] | null>(null);
/** 过了半夜会变，见 `beat`。 */
export const clock = signal(Date.now());
export const today = computed(() => keyOf(new Date(clock())));
export const tomorrow = computed(() => plus(today(), 1));
export const todos = computed(() => (rows() ?? []).map((t) => current(t, today())));
/** 读好了没有。 */
export const loaded = () => rows() !== null;
export const byId = (id: string) => todos().find((t) => t.id === id);

const COLUMNS = ["id", "title", "day", "time", "repeat", "first", "note", "noteTitle", "done", "made", "changed", "told", "list", "memo", "steps", "source", "sourceName", "minutes", "rank"] as const;
const put = (t: Todo) => ({ sql: `INSERT OR REPLACE INTO todos (${COLUMNS.join(", ")}) VALUES (${COLUMNS.map(() => "?").join(", ")})`, params: COLUMNS.map((c): Value => t[c]) });
const make = db.run([{ sql: `CREATE TABLE IF NOT EXISTS todos (id TEXT PRIMARY KEY, title TEXT NOT NULL, day TEXT, time INTEGER, repeat TEXT NOT NULL DEFAULT '', first TEXT,
  note TEXT, noteTitle TEXT NOT NULL DEFAULT '', done INTEGER, made INTEGER NOT NULL, changed INTEGER NOT NULL, told TEXT, list TEXT NOT NULL DEFAULT '', memo TEXT NOT NULL DEFAULT '', steps TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', sourceName TEXT NOT NULL DEFAULT '', minutes INTEGER, rank REAL)` }]);
const ready = make.then(async () => {
  // 以前建的表，少哪几项补哪几项
  const columns = await db.query<{ name: string }>("PRAGMA table_info(todos)");
  const missing = Object.entries(LATER).filter(([name]) => !columns.some((one) => one.name === name));
  if (columns.length && missing.length) await db.run(missing.map(([name, empty]) => ({ sql: `ALTER TABLE todos ADD COLUMN ${name} ${empty === null ? "REAL" : "TEXT NOT NULL DEFAULT ''"}` })));
});
export async function load(): Promise<void> {
  await ready;
  rows.set(await db.query<Record<string, Value>>("SELECT * FROM todos") as unknown as Todo[]);
}

type Shared = Omit<Todo, "id" | "changed" | "told">;
const toShare = ({ id, changed: _, told: __, ...value }: Todo): SyncItem => ({ key: id, value });
/** 写的时候已经过了点的，不用再提醒：不是用户刚写的，就是别的电脑提醒过了。 */
const quiet = (t: Todo): Todo => (t.day !== null && t.time !== null && momentOf(t.day, t.time) <= Date.now() ? { ...t, told: `${t.day} ${t.time}` } : t);
async function write(next: Todo[], gone: string[]): Promise<void> {
  if (rows() === null) await load();
  const now = Date.now();
  const list = next.map((t) => quiet({ ...t, changed: now }));
  await db.run([...list.map(put), ...gone.map((id) => ({ sql: "DELETE FROM todos WHERE id = ?", params: [id] }))]);
  const touched = new Set([...gone, ...list.map((t) => t.id)]);
  rows.set([...rows()!.filter((t) => !touched.has(t.id)), ...list]);
  await sync.put([...list.map(toShare), ...gone.map((key) => ({ key, deleted: true }))]);
}

interface Step { n: number; text: string; back: Todo[]; gone: string[]; order?: string[] }
let count = 0;
const steps = signal<Step[]>([]);
/** 最近做的一件，能撤销。 */
export const last = () => steps().at(-1);
async function act(text: string, next: Todo[], gone: string[] = [], order?: string[]): Promise<void> {
  if (rows() === null) await load();
  const ids = new Set([...next.map((t) => t.id), ...gone]);
  const back = rows()!.filter((t) => ids.has(t.id));
  await write(next, gone);
  steps.update((all) => [...all.slice(-19), { n: ++count, text, back, gone: next.filter((t) => !back.some((b) => b.id === t.id)).map((t) => t.id), ...(order ? { order } : {}) }]);
}
export async function undo(): Promise<void> {
  const step = last();
  if (!step) return;
  await write(step.back, step.gone);
  if (step.order) await order.set(step.order);
  steps.update((all) => all.filter((s) => s !== step));
}

const short = (title: string) => (title.length > 24 ? `${title.slice(0, 24)}…` : title);
export async function add(said: Said, more: Partial<typeof LATER> = {}): Promise<Todo> {
  const now = Date.now();
  const todo: Todo = { ...LATER, ...more, ...said, id: crypto.randomUUID(), first: said.day, note: null, noteTitle: "", done: null, made: now, changed: now, told: null };
  await act(say(`已添加“${short(todo.title)}”`, `Added “${short(todo.title)}”`), [todo]);
  return todo;
}
export async function toggle(id: string): Promise<void> {
  const todo = byId(id);
  if (!todo) return;
  if (todo.done === null) return act(say(`已完成“${short(todo.title)}”`, `Completed “${short(todo.title)}”`), finish(todo, Date.now()));
  // 重复的事里做完的一次：退回到那一天，不多出一件
  const [from, day] = id.split("@") as [string, string?];
  // 推迟出来的那一次写着 `first`，它自己回来，不动后面的
  const parent = day && todo.first === null ? byId(from) : undefined;
  return act(say(`已恢复“${short(todo.title)}”`, `Restored “${short(todo.title)}”`), [parent?.done === null ? { ...parent, day: day!, steps: todo.steps } : { ...todo, done: null }], parent?.done === null ? [id] : []);
}
export function change(id: string, next: Partial<Pick<Todo, "title" | "day" | "time" | "repeat" | "note" | "noteTitle" | keyof typeof LATER>>): Promise<void> {
  const todo = byId(id);
  if (!todo) return Promise.resolve();
  const now = { ...todo, ...next };
  if (now.repeat) now.day ??= today();
  if (now.day === null) now.time = null;
  if (now.day !== todo.day || now.repeat !== todo.repeat) now.first = now.day;
  return act(say(`已更改“${short(now.title)}”`, `Changed “${short(now.title)}”`), [now]);
}
export async function later(id: string, day: string, time: number | null): Promise<void> {
  const todo = byId(id);
  if (todo) await act(say(`已推迟“${short(todo.title)}”`, `Postponed “${short(todo.title)}”`), postpone(todo, day, time));
}
/** 挪到哪天几点、换先后，几件算一步。重复的只挪这一次。 */
export async function move(ids: string[], to: Drop & { minutes?: number }): Promise<void> {
  const all = ids.flatMap((id) => byId(id) ?? []).filter((t) => t.done === null);
  const moved = all.flatMap((t): Todo[] => {
    const time = to.day === null ? null : to.time === undefined ? t.time : to.time;
    const more = { ...(to.rank === undefined ? {} : { rank: to.rank }), ...(to.minutes === undefined ? {} : { minutes: to.minutes }) };
    if (to.day === t.day && time === t.time) return Object.keys(more).length ? [{ ...t, ...more }] : [];
    if (to.day === null) return [{ ...t, day: null, time: null, repeat: "", first: null, ...more }];
    const next = postpone(t, to.day, time);
    return [...next.slice(0, -1), { ...next.at(-1)!, ...more }];
  });
  if (!moved.length) return;
  const where = to.day === null ? say("未设日期", "no date") : [dayText(to.day), typeof to.time === "number" ? timeText(to.time) : ""].filter(Boolean).join(" ");
  const same = all.every((t) => t.day === to.day && (to.time === undefined || to.time === t.time));
  const name = all.length > 1 ? say(`${all.length} 件`, `${all.length} to-dos`) : say(`“${short(all[0]!.title)}”`, `“${short(all[0]!.title)}”`);
  await act(same ? say(`已调整${name}的顺序`, `Reordered ${name}`) : say(`已将${name}移到${where}`, `Moved ${name} to ${where}`), moved);
}
/** 到点了没空，往后推 10 分钟。 */
export const putOff = (id: string) => { const at = new Date(Date.now() + 600_000); return later(id, keyOf(at), at.getHours() * 60 + at.getMinutes()); };
/** 过期的都挪到今天，算一步。 */
export const tidy = () => move(todos().filter((t) => t.done === null && t.day !== null && t.day < today()).map((t) => t.id), { day: today() });
/** 一次收好几件，算一步。 */
export async function collect(all: { title: string; memo: string; source: string; sourceName: string }[]): Promise<void> {
  const now = Date.now();
  const list = all.map((one, i): Todo => ({ ...LATER, ...one, id: crypto.randomUUID(), day: null, time: null, repeat: "", first: null, note: null, noteTitle: "", done: null, made: now + i, changed: now, told: null }));
  if (list.length) await act(say(list.length > 1 ? `已收集 ${list.length} 项` : `已收集“${short(list[0]!.title)}”`, list.length > 1 ? `Added ${list.length} items` : `Added “${short(list[0]!.title)}”`), list);
}

/** 自己建的清单。名字写在每件事上，跟着同步；空的和先后顺序只在本机。 */
const order = saved<string[]>("lists", []);
export const lists = computed(() => listsOf(order(), todos()));
export async function addList(name: string): Promise<void> {
  if (!lists().includes(name)) await order.set([...lists(), name]);
}
/** `to` 是空的就是去掉这个清单，里面的事还在。改成已经有的名字，两个就并成一个。 */
export async function renameList(from: string, to: string): Promise<void> {
  if (from === to) return;
  const before = lists();
  await order.set([...new Set(before.map((one) => (one === from ? to : one)))].filter(Boolean));
  await act(to ? say(`已将清单重命名为“${short(to)}”`, `Renamed the list to “${short(to)}”`) : say(`已移除清单“${short(from)}”，其中的待办已保留`, `Removed the list “${short(from)}”. Its to-dos are kept`), todos().filter((t) => t.list === from).map((t) => ({ ...t, list: to })), [], before);
}
export async function remove(id: string): Promise<void> {
  const todo = byId(id);
  if (todo) await act(say(`已删除“${short(todo.title)}”`, `Deleted “${short(todo.title)}”`), [], [id]);
}
/** 清掉做完很久的，不进“撤销”。 */
export const sweep = (ids: string[]) => (ids.length ? write([], ids) : Promise.resolve());
/** 只记在本机：这一次提醒过了。 */
export async function mark(id: string, told: string): Promise<void> {
  await db.query("UPDATE todos SET told = ? WHERE id = ?", [told, id]);
  rows.update((all) => all && all.map((t) => (t.id === id ? { ...t, told } : t)));
}

export const follow = () => sync.follow({
  async all() {
    if (rows() === null) await load();
    return rows()!.map((t) => ({ ...toShare(t), made: t.made, at: t.changed }));
  },
  async apply(changes: SyncChange[]) {
    if (rows() === null) await load();
    const kept = new Map(rows()!.map((t) => [t.id, t]));
    await db.run(changes.map(({ key, value, deleted, at }) => {
      if (deleted || !value) return { sql: "DELETE FROM todos WHERE id = ?", params: [key] };
      const old = kept.get(key);
      // 旧版本传来的没有后来加的几项，留着本机的，不当成被清空
      const own = old && Object.fromEntries(Object.keys(LATER).map((name) => [name, old[name as keyof typeof LATER]]));
      return put(quiet({ ...LATER, ...own, ...(value as Shared), id: key, changed: at, told: old?.told ?? null }));
    }));
    await load();
  },
});
