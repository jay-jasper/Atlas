// 正在记的这一场，和存下来的那些。字边出边存，中途断了前面的都在。
import { activity, db, notify, openWindow, program, type Running, say, toast } from "atlas-sdk";
import { signal } from "nsh";
import { type Fix, fixed } from "../shared/fixes";
import { saved } from "../shared/saved";
import type { Meeting, Said, Who } from "./text";

/** `app`：空的是电脑里所有声音，`none` 不听。`mic`：空的是系统现在用的，`none` 不听。`agreed` 是用户说过会先征得同意。 */
export const options = saved("options", { language: "", app: "", mic: "", words: "", agreed: false });
/** 听错的词固定改成什么。记的时候就改好，以后搜得到。 */
export const fixes = saved<Fix[]>("fixes", []);
export interface Live {
  id: string;
  began: number;
  paused: boolean;
  stopping: boolean;
  /** 语言包下载到哪了，0 到 1。 */
  loading: number | null;
  /** 真的听上了。 */
  on: boolean;
  levels: Partial<Record<Who, number>>;
  parts: Partial<Record<Who, string>>;
}
export const live = signal<Live | null>(null);
/** 有变化就加一，看着的窗口跟着重读。 */
const changes = signal(0);
export const changed = () => changes();
const tick = () => changes.update((n) => n + 1);

const ready = db.run([
  { sql: "CREATE TABLE IF NOT EXISTS meetings (id TEXT PRIMARY KEY, title TEXT NOT NULL, began INTEGER NOT NULL, ended INTEGER, notes TEXT NOT NULL DEFAULT '')" },
  { sql: "CREATE TABLE IF NOT EXISTS lines (meeting TEXT NOT NULL, id TEXT NOT NULL, who TEXT NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (meeting, id))" },
  // 上次没好好结束的，算到最后一句
  { sql: "UPDATE meetings SET ended = COALESCE((SELECT MAX(at) FROM lines WHERE meeting = meetings.id), began) WHERE ended IS NULL" },
]);
export async function meetings(typed: string): Promise<Meeting[]> {
  await ready;
  const like = `%${typed.trim().replace(/[\\%_]/g, "\\$&")}%`;
  return (await db.query<Record<string, unknown>>("SELECT * FROM meetings WHERE title LIKE ?1 ESCAPE '\\' OR notes LIKE ?1 ESCAPE '\\' OR id IN (SELECT meeting FROM lines WHERE text LIKE ?1 ESCAPE '\\') ORDER BY began DESC LIMIT 300", [like])) as unknown as Meeting[];
}
export async function read(id: string): Promise<{ meeting: Meeting; lines: Said[] } | null> {
  await ready;
  const [meeting] = (await db.query<Record<string, unknown>>("SELECT * FROM meetings WHERE id = ?", [id])) as unknown as Meeting[];
  return meeting ? { meeting, lines: (await db.query<Record<string, unknown>>("SELECT id, who, at, text FROM lines WHERE meeting = ? ORDER BY at", [id])) as unknown as Said[] } : null;
}
export async function change(id: string, what: { title?: string; notes?: string }): Promise<void> {
  for (const [key, value] of Object.entries(what)) await db.run([{ sql: `UPDATE meetings SET ${key === "title" ? "title" : "notes"} = ? WHERE id = ?`, params: [value!, id] }]);
  if (what.title !== undefined) tick();
}
export async function drop(id: string): Promise<void> {
  await db.run([{ sql: "DELETE FROM lines WHERE meeting = ?", params: [id] }, { sql: "DELETE FROM meetings WHERE id = ?", params: [id] }]);
  tick();
}

interface Message {
  loading?: number;
  began?: boolean;
  levels?: Partial<Record<Who, number>>;
  part?: { who: Who; text: string };
  line?: Said;
  drop?: string;
  paused?: boolean;
  stopping?: boolean;
  stopped?: boolean;
  because?: string;
  problem?: string;
}
let helper: Running | undefined;
let finish: (why: string) => Promise<void> = async () => {};
const show = (one: Live) => activity.set({ id: "meeting", title: one.paused ? say("会议记录暂停了", "Meeting notes paused") : say("正在记会议", "Taking meeting notes"), since: one.paused ? undefined : one.began, command: "desk" });

/** 只有用户点了才会到这里。没说过会征得同意的，先打开窗口。 */
export async function start(): Promise<void> {
  if (live()) return;
  const o = await options.ready;
  if (!o.agreed) return void openWindow("desk");
  if (o.app === "none" && o.mic === "none") throw new Error(say("先选要听谁的", "Choose who to listen to first"));
  await Promise.all([ready, fixes.ready]);
  const began = Date.now();
  const id = String(began);
  const time = new Date(began).toLocaleTimeString(say("zh-CN", "en-US"), { hour: "2-digit", minute: "2-digit" });
  const update = (next: Partial<Live>) => live() && live.set({ ...live()!, ...next });
  live.set({ id, began, paused: false, stopping: false, loading: null, on: false, levels: {}, parts: {} });
  /** 一条一条来，收尾时等前面的都存好。 */
  let saving: Promise<unknown> = db.run([{ sql: "INSERT INTO meetings (id, title, began) VALUES (?, ?, ?)", params: [id, say(`${time} 的会议`, `Meeting at ${time}`), began] }]);
  const keep = (sql: string, params: (string | number)[]) => {
    saving = saving.then(() => db.run([{ sql, params }])).then(tick, (error: Error) => toast(say(`有一句没存上：${error.message}`, `A line wasn’t saved: ${error.message}`), true));
  };
  tick();
  finish = async (why) => {
    helper = undefined;
    activity.end("meeting");
    await saving.catch(() => {});
    const now = await read(id);
    // 什么都没听到也没写，不留空的
    if (now && !now.lines.length && !now.meeting.notes.trim()) {
      await drop(id);
      if (!why) toast(say("没有听到说话，这次没有留下", "Nothing was said, so nothing was kept"));
    } else await db.run([{ sql: "UPDATE meetings SET ended = ? WHERE id = ?", params: [Date.now(), id] }]);
    live.set(null);
    tick();
    if (why) toast(why, true);
  };
  try {
    helper = await program.start<Message>("meeting", ["listen"], {
      message(m) {
        if (m.loading !== undefined) update({ loading: m.loading });
        if (m.began) { update({ on: true, loading: null }); void show(live()!); }
        if (m.levels) update({ levels: m.levels });
        if (m.part) update({ parts: { ...live()?.parts, [m.part.who]: fixed(m.part.text, fixes()) } });
        if (m.line) keep("INSERT OR REPLACE INTO lines (meeting, id, who, at, text) VALUES (?, ?, ?, ?, ?)", [id, m.line.id, m.line.who, Math.round(m.line.at), fixed(m.line.text, fixes())]);
        if (m.drop) keep("DELETE FROM lines WHERE meeting = ? AND id = ?", [id, m.drop]);
        if (m.paused !== undefined) { update({ paused: m.paused, levels: {} }); void show(live()!); }
        if (m.stopping) update({ stopping: true });
        if (m.stopped && m.because) void notify({ id: "meeting", title: say(`会议记录停了：${m.because}`, `Meeting notes stopped: ${m.because}`), body: say("前面的已经存好", "Everything so far is saved"), command: "desk" });
        if (m.problem) toast(m.problem, true);
      },
      end: ({ err }) => void finish(err.trim()),
    });
    await helper.send({ do: "start", language: o.language || say("zh-CN", "en-US"), app: o.app, mic: o.mic, hints: o.words.split(/[,，、\n]/).map((w) => w.trim()).filter(Boolean).slice(0, 100) });
  } catch (error) {
    if (!helper) await finish("");
    throw error;
  }
}
export const pause = async () => void (await helper?.send({ do: "pause" }));
export async function stop(): Promise<void> {
  if (!live()) return;
  // 还在下载语言包就不等了
  if (live()!.on) await helper?.send({ do: "stop" });
  else {
    await helper?.stop();
    await finish("");
  }
}
