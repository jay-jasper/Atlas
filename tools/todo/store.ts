// 待办存在数据库里。这里管存、撤销、同步，不管界面。
import { db, say, sync, type SyncChange, type SyncItem, type Value } from "atlas-sdk";
import { computed, signal } from "nsh";
import { current, finish, LATER, listsOf, momentOf, postpone, type Todo } from "./plan";
import { saved } from "../shared/saved";
import { keyOf, plus, type Said } from "../shared/when";

const rows = signal<Todo[] | null>(null);
/** 过了半夜会变，见 `beat`。 */
export const clock = signal(Date.now());
export const today = computed(() => keyOf(new Date(clock())));
export const tomorrow = computed(() => plus(today(), 1));
export const todos = computed(() => (rows() ?? []).map((t) => current(t, today())));
/** 读好了没有。 */
export const loaded = () => rows() !== null;
export const byId = (id: string) => todos().find((t) => t.id === id);

const COLUMNS = ["id", "title", "day", "time", "repeat", "first", "note", "noteTitle", "done", "made", "changed", "told", "list", "memo", "steps", "source", "sourceName"] as const;
const put = (t: Todo) => ({ sql: `INSERT OR REPLACE INTO todos (${COLUMNS.join(", ")}) VALUES (${COLUMNS.map(() => "?").join(", ")})`, params: COLUMNS.map((c): Value => t[c]) });
const make = db.run([{ sql: `CREATE TABLE IF NOT EXISTS todos (id TEXT PRIMARY KEY, title TEXT NOT NULL, day TEXT, time INTEGER, repeat TEXT NOT NULL DEFAULT '', first TEXT,
  note TEXT, noteTitle TEXT NOT NULL DEFAULT '', done INTEGER, made INTEGER NOT NULL, changed INTEGER NOT NULL, told TEXT, list TEXT NOT NULL DEFAULT '', memo TEXT NOT NULL DEFAULT '', steps TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', sourceName TEXT NOT NULL DEFAULT '')` }]);
const ready = make.then(async () => {
  // 有清单以前建的表
  const columns = await db.query<{ name: string }>("PRAGMA table_info(todos)");
  if (columns.length && !columns.some((one) => one.name === "sourceName")) await db.run(Object.keys(LATER).map((name) => ({ sql: `ALTER TABLE todos ADD COLUMN ${name} TEXT NOT NULL DEFAULT ''` })));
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
  await act(say(`记下了“${short(todo.title)}”`, `Added “${short(todo.title)}”`), [todo]);
  return todo;
}
export async function toggle(id: string): Promise<void> {
  const todo = byId(id);
  if (!todo) return;
  if (todo.done === null) return act(say(`做完了“${short(todo.title)}”`, `Done: “${short(todo.title)}”`), finish(todo, Date.now()));
  // 重复的事里做完的一次：退回到那一天，不多出一件
  const [from, day] = id.split("@") as [string, string?];
  // 推迟出来的那一次写着 `first`，它自己回来，不动后面的
  const parent = day && todo.first === null ? byId(from) : undefined;
  return act(say(`“${short(todo.title)}”又回来了`, `“${short(todo.title)}” is back`), [parent?.done === null ? { ...parent, day: day!, steps: todo.steps } : { ...todo, done: null }], parent?.done === null ? [id] : []);
}
export function change(id: string, next: Partial<Pick<Todo, "title" | "day" | "time" | "repeat" | "note" | "noteTitle" | keyof typeof LATER>>): Promise<void> {
  const todo = byId(id);
  if (!todo) return Promise.resolve();
  const now = { ...todo, ...next };
  if (now.repeat) now.day ??= today();
  if (now.day === null) now.time = null;
  if (now.day !== todo.day || now.repeat !== todo.repeat) now.first = now.day;
  return act(say(`改好了“${short(now.title)}”`, `Changed “${short(now.title)}”`), [now]);
}
export async function later(id: string, day: string, time: number | null): Promise<void> {
  const todo = byId(id);
  if (todo) await act(say(`“${short(todo.title)}”推迟了`, `Postponed “${short(todo.title)}”`), postpone(todo, day, time));
}
/** 一次收好几件，算一步。 */
export async function collect(all: { title: string; memo: string; source: string; sourceName: string }[]): Promise<void> {
  const now = Date.now();
  const list = all.map((one, i): Todo => ({ ...LATER, ...one, id: crypto.randomUUID(), day: null, time: null, repeat: "", first: null, note: null, noteTitle: "", done: null, made: now + i, changed: now, told: null }));
  if (list.length) await act(say(list.length > 1 ? `收进来 ${list.length} 件` : `收进来了“${short(list[0]!.title)}”`, list.length > 1 ? `Added ${list.length} items` : `Added “${short(list[0]!.title)}”`), list);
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
  await act(to ? say(`清单改叫“${short(to)}”了`, `Renamed the list to “${short(to)}”`) : say(`去掉了清单“${short(from)}”，里面的事还在`, `Removed the list “${short(from)}”. Its to-dos are still here`), todos().filter((t) => t.list === from).map((t) => ({ ...t, list: to })), [], before);
}
export async function remove(id: string): Promise<void> {
  const todo = byId(id);
  if (todo) await act(say(`删掉了“${short(todo.title)}”`, `Deleted “${short(todo.title)}”`), [], [id]);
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
