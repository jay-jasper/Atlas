// 系统“提醒事项”里没做完的，和待办排在一起，能打勾。只看不存，也不同步；它自己会提醒，这里不再说一遍。
import { program, type Running, say, saveSetting, setting } from "atlas-sdk";
import { platform, signal } from "nsh";
import { LATER, type Todo } from "./plan";
import { todos, toggle } from "./store";

interface Item { id: string; title: string; list: string; color: string; notes: string; made: number; day?: string; time?: number }
type Message = { allowed?: boolean; asked?: boolean; items?: Item[]; ticked?: number; failed?: string };
export const mac = platform.os === "macos";
export const wanted = () => mac && setting("reminders") === true;
/** 还不知道是 `null`。 */
export const allowed = signal<boolean | null>(null);
const asked = signal(false);
const items = signal<Item[]>([]);
/** 这次打开以后打了勾的，留着好反悔。 */
const ticked = signal<(Item & { done: number })[]>([]);

const MARK = "reminder ";
export const isReminder = (id: string) => id.startsWith(MARK);
const todoOf = (one: Item & { done?: number }): Todo => ({
  ...LATER, id: MARK + one.id, title: one.title || say("没有名字", "Untitled"), day: one.day ?? null, time: one.time ?? null, repeat: "", first: null, note: null, noteTitle: "",
  done: one.done ?? null, made: one.made, changed: 0, told: null, list: one.list, memo: one.notes, source: "app:com.apple.reminders", sourceName: say("提醒事项", "Reminders"),
});
export const reminders = (): Todo[] => (wanted() ? [...items().filter((one) => !ticked().some((t) => t.id === one.id)), ...ticked()].map(todoOf) : []);

let helper: Promise<Running> | undefined;
let serial = 0;
const waiting = new Map<number, (failed?: string) => void>();
/** 开着才启动。 */
export const connect = () =>
  (helper ??= program.start<Message>("reminders", ["stay"], {
    message(m) {
      if (m.allowed !== undefined) { allowed.set(m.allowed); asked.set(m.asked ?? true); }
      if (m.items) items.set(m.items);
      if (m.ticked !== undefined) { waiting.get(m.ticked)?.(m.failed); waiting.delete(m.ticked); }
    },
    end: () => {
      helper = undefined;
      for (const done of waiting.values()) done(say("提醒事项没有回应，再试一次", "Reminders didn’t answer. Try again"));
      waiting.clear();
    },
    keep: true,
  }).catch((error: unknown) => { helper = undefined; throw error; }));
const SETTINGS = "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Reminders";
/** 没问过就问，问过没答应的带去系统设置。 */
export async function allow(): Promise<void> {
  if (asked() && allowed() === false) return void (await program.json("todo", ["open", SETTINGS]));
  await (await connect()).send({ ask: true });
}
export async function turn(on: boolean): Promise<void> {
  if (on) await connect(); // 用户不让用本地程序，开关就留在关着
  await saveSetting("reminders", on);
  if (on) return allow();
  const old = helper;
  helper = undefined;
  allowed.set(null);
  items.set([]);
  ticked.set([]);
  await (await old)?.stop();
}
export async function tick(id: string): Promise<void> {
  const own = id.slice(MARK.length);
  const old = ticked().find((one) => one.id === own);
  const one = old ?? items().find((i) => i.id === own);
  if (!one) return;
  const n = ++serial;
  const running = await connect();
  const answer = new Promise<void>((ok, no) => waiting.set(n, (failed) => (failed ? no(new Error(failed)) : ok())));
  await running.send({ tick: own, done: !old, n });
  await answer;
  if (old) {
    const { done: _, ...back } = old;
    items.update((all) => [...all.filter((i) => i.id !== own), back]);
    ticked.update((all) => all.filter((i) => i.id !== own));
  } else ticked.update((all) => [...all, { ...one, done: Date.now() }]);
}
/** 自己的和提醒事项里的，一起。 */
export const everything = () => [...todos(), ...reminders()];
export const flip = (id: string) => (isReminder(id) ? tick(id) : toggle(id));
