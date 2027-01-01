// 笔记存在哪、怎么读和改。
import { db, say, widget } from "atlas-sdk";
import { signal } from "nsh";

export interface Note {
  id: string;
  text: string;
  pinned: number;
  /** 改过的时间，毫秒。 */
  at: number;
  /** 什么时候删的；没删是 `null`。 */
  gone: number | null;
}
/** 删掉的留几天。 */
export const KEPT = 30;
const ready = db.run([
  { sql: "CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, text TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, gone INTEGER)" },
  { sql: "DELETE FROM notes WHERE gone < ?", params: [Date.now() - KEPT * 86_400_000] },
]);
export const round = signal(0);
export async function ask(where: string, params: (string | number)[] = [], most = -1): Promise<Note[]> {
  await ready;
  return (await db.query<Record<string, unknown>>(`SELECT * FROM notes WHERE ${where} ORDER BY pinned DESC, at DESC LIMIT ${most}`, params)) as unknown as Note[];
}
export async function change(sql: string, params: (string | number | null)[]): Promise<void> {
  await ready;
  await db.run([{ sql, params }]);
  round.update((n) => n + 1);
  void show();
}
export const titleOf = (text: string) => text.trim().split("\n")[0]!.replace(/^#+\s*|^[-*]\s+/, "").slice(0, 80) || say("空白笔记", "Blank note");
export async function show(): Promise<void> {
  const top = await ask("gone IS NULL", [], 5);
  widget.set({ rows: top.map((n) => ({ id: n.id, title: titleOf(n.text) })), empty: say("还没有笔记", "No notes yet") });
}
