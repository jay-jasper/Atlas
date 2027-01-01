// 专注：一段专注、一段休息轮着来，写一句要做什么，记下真的专注了多久。
import { activity, db, notify, say, setting, toast } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";
import { begin, type Clock, extend, type Lengths, look, next, pause, type Phase, remaining, resume, spent } from "./clock";
import { now, text } from "./store";
import { dayOf, type Session, sum } from "./week";

/** 重新打开 Atlas 也接着数。 */
export const clock = saved<Clock | null>("clock", null);
export const sessions = signal<Session[]>([]);
/** 图上能往前翻几周。 */
export const WEEKS = 26;
const table = (async () => {
  await db.run([{ sql: "CREATE TABLE IF NOT EXISTS sessions (at INTEGER PRIMARY KEY, spent INTEGER NOT NULL, goal TEXT NOT NULL, full INTEGER NOT NULL)" }]);
  const rows = await db.query<{ at: number; spent: number; goal: string; full: number }>("SELECT * FROM sessions WHERE at > ? ORDER BY at", [Date.now() - (WEEKS + 1) * 7 * 86_400_000]);
  sessions.set(rows.map((r) => ({ ...r, full: r.full === 1 })));
})();
export const focusReady = Promise.all([clock.ready, table]);

const minutes = (id: string, first: number) => Math.max(1, Number(setting(id) ?? first)) * 60_000;
export const lengths = (): Lengths => ({ work: minutes("work", 25), short: minutes("short", 5), long: minutes("long", 15), every: Math.max(1, Number(setting("every") ?? 4)) });
export const phaseName = (phase: Phase) => ({ work: say("专注", "Focus"), short: say("休息", "Break"), long: say("长休息", "Long break") })[phase];
/** 正在走的是什么：做的那件事，没写就说专注。 */
export const aim = (c: Clock) => (c.phase === "work" && c.goal ? c.goal : phaseName(c.phase));
export const left = () => { const c = clock(); return c ? remaining(c, now()) : lengths().work; };
const mine = () => sessions().filter((s) => dayOf(s.at) === dayOf(now()));
/** 今天专注了多久，正在走的也算。 */
export const today = () => { const c = clock(); return sum(mine()) + (c?.phase === "work" ? spent(c, now()) : 0); };
export const rounds = () => mine().filter((s) => s.full).length;

async function put(c: Clock | null): Promise<void> {
  await clock.set(c);
  now.set(Date.now());
  // 休息提醒以后靠它知道你在专注还是在歇，名字只写是哪一段，要做的事写在小字里
  if (!c) activity.end("clock");
  else activity.set({ id: "clock", title: phaseName(c.phase), command: "desk", ...(c.end === null ? { note: say(`已暂停，还剩 ${text(c.left)}`, `Paused, ${text(c.left)} left`) } : { ...(c.phase === "work" && c.goal ? { note: c.goal } : {}), until: c.end }) });
}
/** 不到一分钟的不记。 */
async function record(c: Clock, full: boolean): Promise<void> {
  const one: Session = { at: Date.now(), spent: spent(c, Date.now()), goal: c.goal, full };
  if (c.phase !== "work" || one.spent < 60_000) return;
  await db.query("INSERT OR REPLACE INTO sessions (at, spent, goal, full) VALUES (?, ?, ?, ?)", [one.at, one.spent, one.goal, full ? 1 : 0]);
  sessions.update((all) => [...all, one]);
}

/** 没开始就开始，走着就停，停着就接着走。写了要做什么，走着的就只换成它。 */
export async function toggleFocus(goal?: string): Promise<void> {
  await focusReady;
  const c = clock();
  notify.close("focus");
  if (!c) return put(begin("work", lengths(), Date.now(), 0, goal?.trim() ?? ""));
  if (goal?.trim()) return put({ ...c, goal: goal.trim() });
  await put(c.end === null ? resume(c, Date.now()) : pause(c, Date.now()));
}
export const setGoal = async (goal: string) => { const c = clock(); if (c && c.goal !== goal.trim()) await put({ ...c, goal: goal.trim() }); };
export async function moreFocus(): Promise<void> {
  await focusReady;
  const c = clock();
  if (!c) return toast(say("当前未在专注", "You’re not in a focus session"), true);
  await put(extend(c, 5 * 60_000));
  toast(say("已延长 5 分钟", "5 minutes added"));
}
/** 不走完，直接到下一段。没走完的不算一个。 */
export async function skipFocus(): Promise<void> {
  const c = clock();
  if (!c) return;
  await record(c, false);
  const then = next(c, lengths());
  await put(begin(then.phase, lengths(), Date.now(), c.phase === "work" ? c.round : then.round, c.goal));
}
export async function stopFocus(): Promise<void> {
  await focusReady;
  const c = clock();
  if (!c) return;
  await record(c, false);
  notify.close("focus");
  await put(null);
}
export async function wake(): Promise<void> {
  await focusReady;
  // 关着 Atlas 的时间当作睡着了
  if (clock()) await put(look(clock()!, Date.now()).clock);
}
export async function tickFocus(): Promise<void> {
  const c = clock();
  if (!c || c.end === null) return;
  const { clock: seen, over } = look(c, Date.now());
  if (seen.end !== c.end) await put(seen); // 睡醒了
  else c.seen = seen.seen;
  if (!over) return;
  await record(c, true);
  const then = next(c, lengths());
  const auto = setting<boolean>("auto") !== false;
  // 停在下一段的开头，等用户说开始
  const fresh = begin(then.phase, lengths(), Date.now(), then.round, c.goal);
  await put(auto ? fresh : pause(fresh, Date.now()));
  const rest = Math.round(lengths()[then.phase] / 60_000);
  await notify({ id: "focus", title: c.phase === "work" ? say(`专注时间到，休息 ${rest} 分钟`, `Focus is over. Take a ${rest}-minute break`) : say("休息结束，开始下一次专注", "Break’s over. Time to focus again"), body: auto ? say(`今天已完成 ${rounds()} 次`, `${rounds()} done today`) : say("点击开始", "Click to start"), command: auto ? "desk" : "focus" });
}
