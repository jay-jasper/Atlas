// 正在记的这一场，和存下来的那些。字边出边存，中途断了前面的都在。
import { activity, AtlasError, db, type Hearing, notify, openWindow, say, speech, toast } from "atlas-sdk";
import { signal } from "nsh";
import { type Fix, fixed } from "../shared/fixes";
import { gate, hearing as ears, lacking, SPEECH, WINDOWS } from "../shared/models";
import { saved } from "../shared/saved";
import { sifter } from "./echo";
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

const tables = db.run([
  { sql: "CREATE TABLE IF NOT EXISTS meetings (id TEXT PRIMARY KEY, title TEXT NOT NULL, began INTEGER NOT NULL, ended INTEGER, notes TEXT NOT NULL DEFAULT '')" },
  { sql: "CREATE TABLE IF NOT EXISTS lines (meeting TEXT NOT NULL, id TEXT NOT NULL, who TEXT NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (meeting, id))" },
  // 上次没好好结束的，算到最后一句
  { sql: "UPDATE meetings SET ended = COALESCE((SELECT MAX(at) FROM lines WHERE meeting = meetings.id), began) WHERE ended IS NULL" },
]);
export async function meetings(typed: string): Promise<Meeting[]> {
  await tables;
  const like = `%${typed.trim().replace(/[\\%_]/g, "\\$&")}%`;
  return (await db.query<Record<string, unknown>>("SELECT * FROM meetings WHERE title LIKE ?1 ESCAPE '\\' OR notes LIKE ?1 ESCAPE '\\' OR id IN (SELECT meeting FROM lines WHERE text LIKE ?1 ESCAPE '\\') ORDER BY began DESC LIMIT 300", [like])) as unknown as Meeting[];
}
export async function read(id: string): Promise<{ meeting: Meeting; lines: Said[] } | null> {
  await tables;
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

/** 正在听的两路：话筒是“我”，电脑里的声音是“对方”。 */
const hearing = new Map<Who, Hearing>();
/** 这么久没有人说话就停：忘了关的不能一直听着。 */
const QUIET = 20 * 60_000;
/** 听着听着程序断了，接着听几次。 */
const TRIES = 3;
const show = (one: Live) => activity.set({ id: "meeting", title: one.paused ? say("会议记录已暂停", "Meeting notes paused") : say("正在记录会议", "Taking meeting notes"), since: one.paused ? undefined : one.began, command: "desk" });

/** Windows 上听写的模型，没下载过的在开始页问。 */
export const model = gate();
/** 只有用户点了才会到这里。没说过会征得同意的，先打开窗口。 */
export async function start(): Promise<void> {
  if (live()) return;
  if (model.now()) return void openWindow("desk");
  const o = await options.ready;
  if (!o.agreed) return void openWindow("desk");
  if (o.app === "none" && o.mic === "none") throw new Error(say("请先选择要记录谁的声音", "First choose whose voice to record"));
  await Promise.all([tables, fixes.ready]);
  if (WINDOWS && (await lacking([[SPEECH, ears]])).length) {
    // 从快捷键来的没有界面，打开窗口问
    openWindow("desk");
    if (!(await model.run(SPEECH, ears).catch((error: Error) => { if ((error as AtlasError).detail === "stopped") return false; throw error; })) || live()) return;
  }
  const began = Date.now();
  const id = String(began);
  const time = new Date(began).toLocaleTimeString(say("zh-CN", "en-US"), { hour: "2-digit", minute: "2-digit" });
  const update = (next: Partial<Live>) => live() && live.set({ ...live()!, ...next });
  live.set({ id, began, paused: false, stopping: false, loading: null, on: false, levels: {}, parts: {} });
  /** 一条一条来，收尾时等前面的都存好。 */
  let saving: Promise<unknown> = db.run([{ sql: "INSERT INTO meetings (id, title, began) VALUES (?, ?, ?)", params: [id, say(`${time} 的会议`, `Meeting at ${time}`), began] }]);
  const keep = (sql: string, params: (string | number)[]) => {
    saving = saving.then(() => db.run([{ sql, params }])).then(tick, (error: Error) => toast(say(`有一句未能保存：${error.message}`, `Couldn’t save one line: ${error.message}`), true));
  };
  tick();
  const finish = async (why: string) => {
    hearing.clear();
    activity.end("meeting");
    await saving.catch(() => {});
    const now = await read(id);
    // 什么都没听到也没写，不留空的
    if (now && !now.lines.length && !now.meeting.notes.trim()) {
      await drop(id);
      if (!why) toast(say("没有检测到语音，未保存这次记录", "No speech was detected, so nothing was saved"));
    } else await db.run([{ sql: "UPDATE meetings SET ended = ? WHERE id = ?", params: [Date.now(), id] }]);
    live.set(null);
    tick();
    if (why) toast(why, true);
  };

  const sift = sifter();
  let [count, last] = [0, Date.now()];
  const words = o.words.split(/[,，、\n]/).map((w) => w.trim()).filter(Boolean).slice(0, 100);
  const sides = ([["them", o.app], ["me", o.mic]] as [Who, string][]).filter(([, from]) => from !== "none");
  const ready = new Set<Who>();
  const part = (who: Who, text: string) => update({ parts: { ...live()?.parts, [who]: fixed(text, fixes()) } });
  /** 一路：断了就接着听，直到用户停下。 */
  const listen = async (who: Who, from: string) => {
    for (let turn = 1; ; turn++) {
      const job = speech.listen({
        from: who === "me" ? "mic" : from || "system", ...(who === "me" && from ? { mic: from } : {}), language: o.language || say("zh-CN", "en-US"), words, steady: true,
        onProgress: (loading) => { if (!live()?.on) update({ loading }); },
        onBegan() {
          // 断了重开的时候正暂停着，就接着暂停
          if (live()?.paused) job.pause();
          ready.add(who);
          if (ready.size < sides.length || live()?.on) return;
          last = Date.now();
          update({ on: true, loading: null });
          void show(live()!);
        },
        onPart(text) { last = Date.now(); part(who, text); },
        onLine({ from, to, text }) {
          last = Date.now();
          part(who, "");
          const said = { id: String(++count), from, to, text };
          const { keep: yes, drop: gone } = sift(who, said);
          for (const old of gone) keep("DELETE FROM lines WHERE meeting = ? AND id = ?", [id, old]);
          if (yes) keep("INSERT OR REPLACE INTO lines (meeting, id, who, at, text) VALUES (?, ?, ?, ?, ?)", [id, said.id, who, Math.round(from), fixed(text, fixes())]);
        },
        onLevel: (level) => update({ levels: { ...live()?.levels, [who]: level } }),
      });
      hearing.set(who, job);
      try {
        return await job;
      } catch (error) {
        if (!(error instanceof AtlasError && error.detail === "restarted") || live()?.stopping || turn === TRIES) throw error;
      }
    }
  };
  let why = "";
  const quiet = setInterval(() => {
    if (!live()?.on || live()?.paused || Date.now() - last < QUIET) return;
    void notify({ id: "meeting", title: say("会议记录已停止：20 分钟没有人说话", "Meeting notes stopped: nobody has spoken for 20 minutes"), body: say("之前的内容已保存", "Everything so far is saved"), command: "desk" });
    void stop();
  }, 30_000);
  void Promise.all(sides.map(([who, from]) => listen(who, from).catch((error: Error) => {
    // 一路听不下去了，另一路也停下，存好已经听到的
    hearing.delete(who);
    if (!(error instanceof AtlasError && error.detail === "stopped")) why ||= error.message;
    halt();
  }))).then(() => {
    clearInterval(quiet);
    return finish(why);
  });
}
/** 不听了，最后半句也要定下来。还没听上的不等。 */
function halt(): void {
  if (live()) live.set({ ...live()!, stopping: true });
  for (const job of hearing.values()) job.finish();
}
export async function pause(): Promise<void> {
  const now = live();
  if (!now?.on) return;
  const paused = !now.paused;
  for (const job of hearing.values()) paused ? job.pause() : job.resume();
  live.set({ ...now, paused, levels: {} });
  await show(live()!);
}
export async function stop(): Promise<void> {
  if (live()) halt();
}
