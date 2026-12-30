// 一次对话：读出来、发出去、边答边存。面板和大窗口共用。
import { ai, AiError, type AiJob, type AiLink, ask as question, db, program, say } from "atlas-sdk";
import { effect, signal, untracked } from "nsh";
import { keepImages, options } from "./model";

/** 没答成：为什么，和是哪家。 */
export interface Failure {
  why: string;
  message: string;
  link?: string;
}
export interface Row {
  id: string;
  role: "user" | "assistant";
  text: string;
  images: string[];
  failed?: Failure;
}
export interface Chat {
  id: string;
  title: string;
  /** 和哪家聊的，空着是还没定。接着聊还用它：换一家就是把前面说的都发过去，要用户自己换。 */
  link: string;
  /** 那家叫什么。删掉了也还写得出来。 */
  name: string;
  /** 用户给这次挑的模型，空着就用那家的。 */
  model: string;
  /** 命令那边的会话编号，用来接着聊。 */
  session: string;
  at: number;
}
export const ready = db.run([
  { sql: "CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, title TEXT, link TEXT, name TEXT, model TEXT, session TEXT, at INTEGER)" },
  { sql: "CREATE TABLE IF NOT EXISTS turns (id TEXT PRIMARY KEY, chat TEXT, role TEXT, text TEXT, images TEXT, failed TEXT, at INTEGER)" },
]);
/** 对话有变化就加一，列表跟着重读。 */
const changes = signal(0);
export const changed = () => changes();
const tick = () => changes.update((n) => n + 1);
let last = Date.now();
const newId = () => String((last = Math.max(last + 1, Date.now())));
const keepTurn = (chat: string, t: Row) => db.run([{ sql: "INSERT OR REPLACE INTO turns (id, chat, role, text, images, failed, at) VALUES (?, ?, ?, ?, ?, ?, ?)", params: [t.id, chat, t.role, t.text, JSON.stringify(t.images), t.failed ? JSON.stringify(t.failed) : null, Number(t.id)] }]);
async function keepChat(c: Chat): Promise<void> {
  await db.run([{ sql: "INSERT OR REPLACE INTO chats (id, title, link, name, model, session, at) VALUES (?, ?, ?, ?, ?, ?, ?)", params: [c.id, c.title, c.link, c.name, c.model, c.session, c.at] }]);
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

export type Talk = ReturnType<typeof talk>;
/** 打开一次对话；没写 `id` 就是新的，说了第一句才存。`moved` 是有新字了，界面该往下滚。 */
export function talk(id: string | undefined, moved: () => void) {
  const chat = signal<Chat | null>(null);
  const turns = signal<Row[]>([]);
  /** 用哪家。新对话跟着默认的；`null` 是一家都没接。 */
  const using = signal<AiLink | null>(null);
  /** 用户给这次对话挑的，不跟着默认的变。 */
  let mine = id !== undefined;
  const model = signal("");
  const loaded = signal(false);
  const busy = signal(false);
  let job: AiJob | undefined;
  const follow = async () => {
    const now = await ai.now().catch(() => null);
    if (!mine) using.set(now);
  };
  void (async () => {
    await ready;
    if (id) {
      const [found] = (await db.query<Record<string, string>>("SELECT * FROM chats WHERE id = ?", [id])) as unknown as Chat[];
      const rows = await db.query<Record<string, string>>("SELECT * FROM turns WHERE chat = ? ORDER BY at", [id]);
      if (found) chat.set(found);
      turns.set(rows.map((r) => ({ id: r.id!, role: r.role as Row["role"], text: r.text!, images: JSON.parse(r.images || "[]") as string[], failed: r.failed ? (JSON.parse(r.failed) as Failure) : undefined })));
      moved();
    }
    const old = chat();
    mine = !!old?.link;
    if (old?.link) using.set({ id: old.link, name: old.name, kind: "" });
    model.set(old?.model ?? "");
    await follow();
    loaded.set(true);
  })();
  effect(() => {
    if (ai.changed()) untracked(() => void follow());
  });

  const answer = async (now: Chat, history: Row[]) => {
    const reply: Row = { id: newId(), role: "assistant", text: "", images: [] };
    busy.set(true);
    turns.set([...history, reply]);
    moved();
    const show = (next: Partial<Row>) => {
      Object.assign(reply, next);
      turns.set([...history, { ...reply }]);
    };
    try {
      job = ai.ask({ system: options().system, link: now.link || null, model: now.model, keep: true, session: now.session, turns: history.map(({ role, text, images: files }) => ({ role, text: text || (files.length ? say("看这张图", "Look at this image") : ""), images: files })) }, (add) => { show({ text: reply.text + add }); moved(); });
      const done = await job.done;
      if (done.text !== reply.text) show({ text: done.text }); // 陆续到的可能比结果晚，以结果为准
      if (done.link && done.link !== now.link) {
        now.link = done.link;
        now.name = using()?.name ?? "";
        mine = true;
      }
      now.session = done.stopped ? "" : (done.session ?? "");
      chat.set({ ...now });
      await keepChat(now);
      if (done.cut) show({ failed: { why: "long", message: say("太长，说到一半停了", "Cut off because it got too long"), link: now.link } });
    } catch (error) {
      const { why, link } = error instanceof AiError ? error : { why: "other", link: undefined };
      show({ failed: { why, message: (error as Error).message, link: link ?? (now.link || undefined) } });
    }
    job = undefined;
    busy.set(false);
    if (reply.text || reply.failed) await keepTurn(now.id, reply);
    else turns.set(history);
  };
  /** 换一家或换一个模型接着聊：那边没有前面的记录，从头带上。 */
  const use = (next: AiLink, picked = ""): void => {
    mine = true;
    using.set(next);
    model.set(picked);
    const now = chat();
    if (now) { chat.set({ ...now, link: next.id, name: next.name, model: picked, session: "" }); void keepChat(chat()!); }
  };
  return {
    use, chat: () => chat(), turns: () => turns(), using: () => using(), model: () => model(), busy: () => busy(), loaded: () => loaded(),
    stop: () => job?.stop(),
    async send(text: string, files: string[], title = text): Promise<void> {
      const images = await keepImages(files);
      const now = chat() ?? { id: newId(), title: (title || say("一张图", "An image")).replace(/\s+/g, " ").slice(0, 60), link: mine ? (using()?.id ?? "") : "", name: using()?.name ?? "", model: model(), session: "", at: 0 };
      const user: Row = { id: newId(), role: "user", text, images };
      const before = turns().filter((t) => t.failed === undefined);
      turns.set([...before, user]);
      now.at = Date.now();
      chat.set({ ...now });
      await keepChat(now);
      await keepTurn(now.id, user);
      await answer(now, [...before, user]);
    },
    /** 重新回答；`link` 是换那一家答，用户点了才换。 */
    async again(link?: string): Promise<void> {
      const other = link ? (await ai.links()).find((one) => one.id === link) : undefined;
      if (other) use(other);
      const history = turns().slice(0, turns().findLastIndex((t) => t.role === "user") + 1);
      for (const t of turns().slice(history.length)) await db.run([{ sql: "DELETE FROM turns WHERE id = ?", params: [t.id] }]);
      // 那边记着刚才那次回答，重问要从头带上
      chat.set({ ...chat()!, session: "" });
      await answer(chat()!, history);
    },
  };
}
