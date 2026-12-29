// 一次对话：读出来、发出去、边答边存。面板和大窗口共用。
import { ask as question, db, program, say } from "atlas-sdk";
import { signal } from "nsh";
import { ask, current, type Kind, options, type Turn } from "./model";

export interface Row extends Turn {
  id: string;
  failed?: string;
}
export interface Chat {
  id: string;
  title: string;
  kind: Kind;
  /** 命令那边的会话编号，用来接着聊。 */
  session: string;
  at: number;
}
export const ready = db.run([
  { sql: "CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, title TEXT, kind TEXT, session TEXT, at INTEGER)" },
  { sql: "CREATE TABLE IF NOT EXISTS turns (id TEXT PRIMARY KEY, chat TEXT, role TEXT, text TEXT, images TEXT, failed TEXT, at INTEGER)" },
]);
/** 对话有变化就加一，列表跟着重读。 */
const changes = signal(0);
export const changed = () => changes();
const tick = () => changes.update((n) => n + 1);
let last = Date.now();
const newId = () => String((last = Math.max(last + 1, Date.now())));
const keepTurn = (chat: string, t: Row) => db.run([{ sql: "INSERT OR REPLACE INTO turns (id, chat, role, text, images, failed, at) VALUES (?, ?, ?, ?, ?, ?, ?)", params: [t.id, chat, t.role, t.text, JSON.stringify(t.images), t.failed ?? null, Number(t.id)] }]);
async function keepChat(c: Chat): Promise<void> {
  await db.run([{ sql: "INSERT OR REPLACE INTO chats (id, title, kind, session, at) VALUES (?, ?, ?, ?, ?)", params: [c.id, c.title, c.kind, c.session, c.at] }]);
  tick();
}

/** 标题或说过的话里有 `typed` 的对话，新的在前。 */
export async function chats(typed: string): Promise<Chat[]> {
  await ready;
  const like = `%${typed.trim().replace(/[\\%_]/g, "\\$&")}%`;
  return (await db.query<Record<string, string>>("SELECT * FROM chats WHERE title LIKE ? ESCAPE '\\' OR id IN (SELECT chat FROM turns WHERE text LIKE ? ESCAPE '\\') ORDER BY at DESC LIMIT 300", [like, like])) as unknown as Chat[];
}
export async function rename(c: Chat, title: string): Promise<void> {
  if (!title.trim() || title.trim() === c.title) return;
  await db.run([{ sql: "UPDATE chats SET title = ? WHERE id = ?", params: [title.trim(), c.id] }]);
  tick();
}
/** 问过再删，连带上的截图一起。返回删了没有。 */
export async function drop(c: Chat): Promise<boolean> {
  if ((await question(say(`删除“${c.title}”？`, `Delete “${c.title}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) !== 0) return false;
  const rows = await db.query<{ images: string }>("SELECT images FROM turns WHERE chat = ?", [c.id]);
  await program.json("chat", ["drop", ...rows.flatMap((r) => JSON.parse(r.images || "[]") as string[])]);
  await db.run([{ sql: "DELETE FROM turns WHERE chat = ?", params: [c.id] }, { sql: "DELETE FROM chats WHERE id = ?", params: [c.id] }]);
  tick();
  return true;
}
export const isImage = (file: string) => /\.(png|jpe?g|gif|webp|heic|tiff?)$/i.test(file);

export type Talk = ReturnType<typeof talk>;
/** 打开一次对话；没写 `id` 就是新的，说了第一句才存。`moved` 是有新字了，界面该往下滚。 */
export function talk(id: string | undefined, moved: () => void) {
  const chat = signal<Chat | null>(null);
  const turns = signal<Row[]>([]);
  const kind = signal<Kind | null>(null);
  const loaded = signal(false);
  const busy = signal(false);
  let stop: (() => void) | undefined;
  void (async () => {
    await ready;
    if (id) {
      const [found] = (await db.query<Record<string, string>>("SELECT * FROM chats WHERE id = ?", [id])) as unknown as Chat[];
      const rows = await db.query<Record<string, string>>("SELECT * FROM turns WHERE chat = ? ORDER BY at", [id]);
      if (found) chat.set(found);
      turns.set(rows.map((r) => ({ id: r.id!, role: r.role as Row["role"], text: r.text!, images: JSON.parse(r.images || "[]") as string[], failed: r.failed ?? undefined })));
      moved();
    }
    kind.set(chat()?.kind ?? (await current().catch(() => null)));
    loaded.set(true);
  })();

  const answer = async (now: Chat, history: Row[]) => {
    const reply: Row = { id: newId(), role: "assistant", text: "", images: [] };
    busy.set(true);
    turns.set([...history, reply]);
    moved();
    const show = (next: Partial<Row>) => {
      Object.assign(reply, next);
      turns.set([...history, { ...reply }]);
    };
    const job = ask(now.kind, { system: options().system, session: now.session, turns: history }, (add) => { show({ text: reply.text + add }); moved(); });
    stop = job.stop;
    try {
      const done = await job.done;
      if (done.session) { now.session = done.session; chat.set({ ...now }); await keepChat(now); }
      if (done.stopped) now.session = "";
      if (done.cut) show({ failed: say("太长，说到一半停了", "Cut off because it got too long") });
    } catch (error) {
      show({ failed: (error as Error).message });
    }
    stop = undefined;
    busy.set(false);
    if (reply.text || reply.failed) await keepTurn(now.id, reply);
    else turns.set(history);
  };
  return {
    chat: () => chat(), turns: () => turns(), kind: () => kind(), busy: () => busy(), loaded: () => loaded(),
    /** 换一个 AI 接着聊：那边没有前面的记录，从头带上。 */
    use(next: Kind): void {
      kind.set(next);
      const now = chat();
      if (now) { chat.set({ ...now, kind: next, session: "" }); void keepChat(chat()!); }
    },
    stop: () => stop?.(),
    async send(text: string, images: string[], title = text): Promise<void> {
      const now = chat() ?? { id: newId(), title: (title || say("一张图", "An image")).replace(/\s+/g, " ").slice(0, 60), kind: kind()!, session: "", at: 0 };
      const user: Row = { id: newId(), role: "user", text, images };
      const before = turns().filter((t) => t.failed === undefined);
      turns.set([...before, user]);
      now.at = Date.now();
      chat.set({ ...now });
      await keepChat(now);
      await keepTurn(now.id, user);
      await answer(now, [...before, user]);
    },
    async again(): Promise<void> {
      const history = turns().slice(0, turns().findLastIndex((t) => t.role === "user") + 1);
      for (const t of turns().slice(history.length)) await db.run([{ sql: "DELETE FROM turns WHERE id = ?", params: [t.id] }]);
      // 那边记着刚才那次回答，重问要从头带上
      chat.set({ ...chat()!, session: "" });
      await answer(chat()!, history);
    },
  };
}
