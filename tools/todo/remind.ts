// 系统“提醒事项”里没做完的有哪些、打勾、问权限。待办和日历用同一份写法。
import { AtlasError, type Reminder, reminders, saveSetting, say, setting, system } from "atlas-sdk";
import { platform, signal } from "nsh";

export type Item = Reminder;
export const mac = platform.os === "macos";
export const wanted = () => mac && setting("reminders") === true;
/** 还不知道是 `null`。 */
export const allowed = signal<boolean | null>(null);
const asked = signal(false);
/** 读不到时说为什么，写在自己那一块旁边，不挡别的。 */
export const trouble = signal("");
const items = signal<Item[]>([]);
/** 这次打开以后打了勾的，留着好反悔。 */
const ticked = signal<(Item & { done: number })[]>([]);
export const all = (): (Item & { done?: number })[] => (wanted() ? [...items().filter((one) => !ticked().some((t) => t.id === one.id)), ...ticked()] : []);

let listening: Promise<() => void> | undefined;
let reads = 0;
async function read(): Promise<void> {
  const n = ++reads;
  try {
    const found = await reminders.left();
    if (n === reads) items.set(found);
  } catch (error) {
    if (!(error instanceof AtlasError && error.code === "system")) trouble.set(String((error as Error).message));
  }
}
/** 开着才听，有变化就重读。第一次 Atlas 会问用户，系统还不问。 */
export const connect = () =>
  (listening ??= reminders.onChanged((access) => {
    trouble.set("");
    allowed.set(access.allowed);
    asked.set(access.asked);
    if (access.allowed) void read();
    else items.set([]);
  }, () => {
    listening = undefined;
    trouble.set(say("“提醒事项”没有响应，请重试", "Reminders didn’t respond. Try again"));
  }).catch((error: unknown) => { listening = undefined; trouble.set(error instanceof Error ? error.message : String(error)); throw error; }));
/** 没问过就问，问过没答应的带去系统设置。 */
export async function allow(): Promise<void> {
  await connect();
  const now = await reminders.access();
  if (now.asked && !now.allowed) await system.guide("reminders");
  else await reminders.allow();
}
export async function turn(on: boolean): Promise<void> {
  if (on) await connect(); // 用户不让用，开关就留在关着
  await saveSetting("reminders", on);
  if (on) return allow();
  const old = listening;
  listening = undefined;
  reads++;
  allowed.set(null);
  trouble.set("");
  items.set([]);
  ticked.set([]);
  (await old)?.();
}
/** 打勾，再来一次就是反悔。 */
export async function tick(id: string): Promise<void> {
  const old = ticked().find((one) => one.id === id);
  const one = old ?? items().find((i) => i.id === id);
  if (!one) return;
  await reminders.save({ done: !old }, id);
  if (old) {
    const { done: _, ...back } = old;
    items.update((now) => [...now.filter((i) => i.id !== id), back]);
    ticked.update((now) => now.filter((i) => i.id !== id));
  } else ticked.update((now) => [...now, { ...one, done: Date.now() }]);
}
