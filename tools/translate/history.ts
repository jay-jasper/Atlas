// 翻过的，存在这个工具自己的加密数据库里。
import { db } from "atlas-sdk";
import { signal } from "nsh";
import type { Engine, Made } from "./engine";

export interface Entry {
  id: string;
  /** 原文。 */
  text: string;
  made: string;
  source: string;
  target: string;
  engine: Engine;
  at: number;
  starred: number;
}

let opening: Promise<unknown> | undefined;
const open = () => (opening ??= db.run([{
  sql: `CREATE TABLE IF NOT EXISTS history (id TEXT PRIMARY KEY, text TEXT NOT NULL, made TEXT NOT NULL, source TEXT NOT NULL, target TEXT NOT NULL,
    engine TEXT NOT NULL, at INTEGER NOT NULL, starred INTEGER NOT NULL DEFAULT 0, search TEXT NOT NULL)`,
}]).catch((error: unknown) => {
  opening = undefined; // 下次再试
  throw error;
}));

const changed = signal(0);
/** 历史变了几次，读它就跟着变。 */
export const version = () => changed();
const change = async (sql: string, params: (string | number)[] = []) => {
  await open();
  await db.query(sql, params);
  changed.update((n) => n + 1);
};

/** 每个词都要在原文或译文里。shortcut: 一次最多列 500 条，更早的靠搜；有人嫌少再分页。 */
export async function find(text: string, starred: boolean): Promise<Entry[]> {
  await open();
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const where = [...words.map((_, i) => `instr(search, ?${i + 1})`), ...(starred ? ["starred = 1"] : [])].join(" AND ");
  return db.query<Entry>(`SELECT id, text, made, source, target, engine, at, starred FROM history ${where && `WHERE ${where}`} ORDER BY at DESC LIMIT 500`, words);
}

/** 接着改同一段话，还是换了一段：头尾一样的部分超过短的那段的一半，就算同一段。 */
export function continues(before: string, after: string): boolean {
  const short = Math.min(before.length, after.length);
  let head = 0;
  while (head < short && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < short - head && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  return (head + tail) * 2 > short;
}

/** 收藏的是不是正在看的这份译文。几家翻的不一样，只亮收藏了的那份；空行排得不同不算。 */
export const isStarred = (entry: Entry | null | undefined, made?: string) => Boolean(entry?.starred && made !== undefined && entry.made.replace(/\s+/g, "") === made.replace(/\s+/g, ""));
/** 这句翻成这种语言，记过没有。 */
export async function held(text: string, target: string): Promise<Entry | null> {
  await open();
  return (await db.query<Entry>(`SELECT ${ALL} FROM history WHERE text = ? AND target = ?`, [text, target]))[0] ?? null;
}
export async function read(id: string): Promise<Entry | null> {
  await open();
  return (await db.query<Entry>(`SELECT ${ALL} FROM history WHERE id = ?`, [id]))[0] ?? null;
}
/** 全部收藏，先收的在前。存成文件用，不设上限。 */
export async function stars(): Promise<Entry[]> {
  await open();
  return db.query<Entry>(`SELECT ${ALL} FROM history WHERE starred = 1 ORDER BY at`);
}

let writing: Promise<unknown> = Promise.resolve();
/** 记下一条。边写边翻时一直改同一条，不会每停一下就多一条；收藏了的不改。`last` 到写的时候才问，前一条可能刚记好。返回记在哪一条。 */
export function keep(typed: string, engine: Engine, made: Made, last: () => Entry | null, starred = 0): Promise<Entry> {
  const done = writing.then(async () => {
    const had = await held(typed, made.to);
    // 收藏的是那一份译文，再翻一次、换一家翻都不盖掉它，除非又点了收藏
    if (had?.starred && !starred) return had;
    const old = last();
    // 可能刚在另一个窗口收藏了，重新看一眼
    const before = old && (await read(old.id));
    const again = before && !before.starred && before.target === made.to && continues(before.text, typed) ? before : undefined;
    const entry: Entry = {
      id: had?.id ?? again?.id ?? crypto.randomUUID(), text: typed, made: made.text, source: made.from, target: made.to, engine, at: Date.now(), starred,
    };
    const { sql, params } = add(entry);
    await change(sql, params);
    return entry;
  });
  writing = done.catch(() => undefined);
  return done;
}
export const star = (id: string, on: boolean) => change("UPDATE history SET starred = ?2 WHERE id = ?1", [id, Number(on)]);
const ALL = "id, text, made, source, target, engine, at, starred";
const add = (entry: Entry) => ({
  sql: `INSERT OR REPLACE INTO history (${ALL}, search) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  params: [entry.id, entry.text, entry.made, entry.source, entry.target, entry.engine, entry.at, entry.starred, `${entry.text}\n${entry.made}`.toLowerCase()],
});
/** 刚删掉的，还能放回来。只在内存里，窗口关了就没了。 */
export const gone = signal<Entry[]>([]);
let fading: ReturnType<typeof setTimeout> | undefined;
/** 删掉以后多久还能撤销。 */
const REGRET = 12_000;
async function take(where: string, params: string[] = []): Promise<void> {
  await open();
  const all = await db.query<Entry>(`SELECT ${ALL} FROM history WHERE ${where}`, params);
  await change(`DELETE FROM history WHERE ${where}`, params);
  gone.set(all);
  clearTimeout(fading);
  fading = setTimeout(() => gone.set([]), REGRET);
}
export const forget = (id: string) => take("id = ?", [id]);
/** 收藏的留下。 */
export const clear = () => take("starred = 0");
export async function restore(): Promise<void> {
  const all = gone();
  gone.set([]);
  await db.run(all.map(add));
  changed.update((n) => n + 1);
}
