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

let writing: Promise<unknown> = Promise.resolve();
/** 记下一条。边写边翻时一直改同一条，不会每停一下就多一条；收藏了的不改。`last` 到写的时候才问，前一条可能刚记好。返回记在哪一条。 */
export function keep(typed: string, engine: Engine, made: Made, last: () => Entry | null, starred = 0): Promise<Entry> {
  const done = writing.then(async () => {
    await open();
    const [had] = await db.query<Pick<Entry, "id" | "starred">>("SELECT id, starred FROM history WHERE text = ? AND target = ?", [typed, made.to]);
    const before = last();
    const again = before && !before.starred && before.target === made.to && continues(before.text, typed) ? before : undefined;
    const entry: Entry = {
      id: had?.id ?? again?.id ?? crypto.randomUUID(), text: typed, made: made.text, source: made.from, target: made.to, engine, at: Date.now(), starred: starred || (had?.starred ?? 0),
    };
    await change(
      "INSERT OR REPLACE INTO history (id, text, made, source, target, engine, at, starred, search) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [entry.id, entry.text, entry.made, entry.source, entry.target, entry.engine, entry.at, entry.starred, `${typed}\n${made.text}`.toLowerCase()],
    );
    return entry;
  });
  writing = done.catch(() => undefined);
  return done;
}
export const star = (id: string, on: boolean) => change("UPDATE history SET starred = ?2 WHERE id = ?1", [id, Number(on)]);
export const forget = (id: string) => change("DELETE FROM history WHERE id = ?", [id]);
/** 收藏的留下。 */
export const clear = () => change("DELETE FROM history WHERE starred = 0");
