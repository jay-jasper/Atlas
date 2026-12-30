// 和系统“提醒事项”说话：没做完的有哪些、打勾、问权限。待办和日历各自启动自己的一份，写法是同一份。
import { program, type Running, say, saveSetting, setting } from "atlas-sdk";
import { platform, signal } from "nsh";

export interface Item { id: string; title: string; list: string; color: string; notes: string; made: number; day?: string; time?: number }
type Message = { allowed?: boolean; asked?: boolean; items?: Item[]; ticked?: number; failed?: string };
export const mac = platform.os === "macos";
export const wanted = () => mac && setting("reminders") === true;
/** 还不知道是 `null`。 */
export const allowed = signal<boolean | null>(null);
const asked = signal(false);
/** 连不上时说为什么，写在自己那一块旁边，不挡别的。 */
export const trouble = signal("");
const items = signal<Item[]>([]);
/** 这次打开以后打了勾的，留着好反悔。 */
const ticked = signal<(Item & { done: number })[]>([]);
export const all = (): (Item & { done?: number })[] => (wanted() ? [...items().filter((one) => !ticked().some((t) => t.id === one.id)), ...ticked()] : []);

let helper: Promise<Running> | undefined;
let serial = 0;
const waiting = new Map<number, (failed?: string) => void>();
/** 开着才启动。 */
export const connect = () =>
  (helper ??= program.start<Message>("reminders", ["stay"], {
    message(m) {
      trouble.set("");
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
  }).catch((error: unknown) => { helper = undefined; trouble.set(say("提醒事项没有打开", "Reminders didn’t open")); throw error; }));
const SETTINGS = "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Reminders";
/** 没问过就问，问过没答应的带去系统设置。 */
export async function allow(open: (link: string) => unknown): Promise<void> {
  if (asked() && allowed() === false) return void (await open(SETTINGS));
  await (await connect()).send({ ask: true });
}
export async function turn(on: boolean, open: (link: string) => unknown): Promise<void> {
  if (on) await connect(); // 用户不让用本地程序，开关就留在关着
  await saveSetting("reminders", on);
  if (on) return allow(open);
  const old = helper;
  helper = undefined;
  allowed.set(null);
  items.set([]);
  ticked.set([]);
  await (await old)?.stop();
}
/** 打勾，再来一次就是反悔。 */
export async function tick(id: string): Promise<void> {
  const old = ticked().find((one) => one.id === id);
  const one = old ?? items().find((i) => i.id === id);
  if (!one) return;
  const n = ++serial;
  const running = await connect();
  const answer = new Promise<void>((ok, no) => waiting.set(n, (failed) => (failed ? no(new Error(failed)) : ok())));
  await running.send({ tick: id, done: !old, n });
  await answer;
  if (old) {
    const { done: _, ...back } = old;
    items.update((now) => [...now.filter((i) => i.id !== id), back]);
    ticked.update((now) => now.filter((i) => i.id !== id));
  } else ticked.update((now) => [...now, { ...one, done: Date.now() }]);
}
