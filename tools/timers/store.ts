// 计时器和秒表。这里管走、存、到点，不管界面。
import { activity, notify, perform, say, toast } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";
import { clock } from "../shared/units";

export interface Timer { id: string; name: string; length: number; /** 停着是 `null`。 */ end: number | null; /** 停着时还剩多少。 */ left: number; /** 到了，通知过了，等用户理它。 */ rang?: boolean }
export interface Watch { /** 没在走是 `null`。 */ since: number | null; sum: number; /** 每圈记下时的总时间。 */ laps: number[] }
const NEW: Watch = { since: null, sum: 0, laps: [] };
/** 按真实时间走：Atlas 关着、电脑睡着，锅里的面也在煮。 */
export const timers = saved<Timer[]>("timers", []);
export const watch = saved<Watch>("watch", NEW);
/** 最近用过的，再来一次只要按一下。 */
export const recent = saved<{ name: string; length: number }[]>("recent", []);
export const now = signal(Date.now());
export const ready = Promise.all([timers.ready, watch.ready, recent.ready]);

export const left = (t: Timer) => (t.end === null ? t.left : Math.max(0, t.end - now()));
export const passed = () => watch().sum + (watch().since === null ? 0 : now() - watch().since!);
export const text = (ms: number) => clock(Math.ceil(ms / 1000));
export const precise = (ms: number) => `${clock(ms / 1000)}.${Math.floor(ms / 100) % 10}`;
export const long = (ms: number) => {
  const all = Math.round(ms / 1000);
  const [h, m, s] = [Math.floor(all / 3600), Math.floor(all / 60) % 60, all % 60];
  return [h && say(`${h} 小时`, `${h} h`), m && say(`${m} 分钟`, `${m} min`), s && say(`${s} 秒`, `${s} s`)].filter(Boolean).join(" ") || say("0 分钟", "0 min");
};
export const clockAt = (at: number) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
export const late = (t: Timer) => { const ago = Math.floor((now() - t.end!) / 60_000); return ago < 1 ? say("时间到", "Time’s up") : say(`已过 ${ago} 分钟`, `${ago} min ago`); };
export const nameOf = (t: { name: string; length: number }) => t.name || long(t.length);
export const spoken = (one: { ms: number; until?: number }) => (one.until ? say(`到 ${clockAt(one.until)}`, `Until ${clockAt(one.until)}`) : long(one.ms));

export async function put(list: Timer[]): Promise<void> {
  const gone = timers().filter((old) => !list.some((t) => t.id === old.id));
  await timers.set(list);
  now.set(Date.now());
  for (const t of gone) activity.end(t.id);
  for (const t of list) activity.set({ id: t.id, title: nameOf(t), command: "list", ...(t.rang ? { waiting: true, since: t.end!, note: say(`${clockAt(t.end!)} 时间到`, `Was due at ${clockAt(t.end!)}`), buttons: [{ id: "more", title: say("延长 1 分钟", "Add 1 min") }, { id: "done", title: say("关闭", "Dismiss") }] } : t.end === null ? { note: say(`已暂停，还剩 ${text(t.left)}`, `Paused, ${text(t.left)} left`) } : { until: t.end }) });
}
export async function begin(name: string, length: number): Promise<void> {
  await ready;
  await recent.set([{ name, length }, ...recent().filter((r) => r.name !== name || r.length !== length)].slice(0, 6));
  await put([...timers(), { id: `t${Date.now().toString(36)}`, name, length, end: Date.now() + length, left: length }].sort((a, b) => left(a) - left(b)));
  toast(say(`${name ? `“${name}”` : ""}${long(length)}，已开始`, `${name ? `“${name}”, ` : ""}${long(length)}, started`));
}
const change = (id: string, next: (t: Timer) => Timer) => put(timers().map((t) => (t.id === id ? next(t) : t)));
export const toggle = (id: string) => change(id, (t) => (t.end === null ? { ...t, end: Date.now() + t.left } : { ...t, end: null, left: left(t) }));
export const more = (id: string) => change(id, (t) => (t.rang ? { ...t, rang: false, end: Date.now() + 60_000 } : t.end === null ? { ...t, left: t.left + 60_000 } : { ...t, end: t.end + 60_000 }));
export const remove = (id: string) => put(timers().filter((t) => t.id !== id));
// 到了的留在刘海岛里，在那里按了就算理过，通知也收掉
activity.onButton((id, button) => {
  notify.close(id);
  void perform(() => (button === "more" ? more(id) : remove(id)));
});

export async function setWatch(next: Watch): Promise<void> {
  await watch.set(next);
  now.set(Date.now());
  if (next.since === null) activity.end("watch");
  else activity.set({ id: "watch", title: say("秒表", "Stopwatch"), since: next.since - next.sum, command: "list" });
}
export const resetWatch = () => setWatch(NEW);
export const lap = () => watch.set({ ...watch(), laps: [...watch().laps, passed()] });
export async function press(): Promise<void> {
  await watch.ready;
  now.set(Date.now());
  const w = watch();
  await setWatch(w.since === null ? { ...w, since: Date.now() } : { ...w, since: null, sum: passed() });
  toast(w.since === null ? say("秒表正在运行", "Stopwatch running") : say(`已停止，${precise(watch().sum)}`, `Stopped at ${precise(watch().sum)}`));
}

/** 每秒看一次：到了的留着，用户理了才走。 */
export async function tick(): Promise<void> {
  const over = timers().filter((t) => !t.rang && t.end !== null && t.end <= Date.now());
  if (!over.length) return;
  await put(timers().map((t) => (over.includes(t) ? { ...t, rang: true } : t)));
  for (const t of over) {
    const ago = Math.round((Date.now() - t.end!) / 60_000);
    await notify({ id: t.id, title: t.name || say("时间到", "Time’s up"), body: ago > 1 ? say(`${long(t.length)}，${ago} 分钟前时间到`, `${long(t.length)}, up ${ago} minutes ago`) : say(`${long(t.length)}时间到`, `${long(t.length)} is up`), command: "list" });
  }
}
