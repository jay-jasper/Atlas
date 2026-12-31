// 右边那一栏里今天的日程。只读，只有打开那一栏才听，也才问权限。
import { AtlasError, calendar, type CalendarEvent, say, system } from "atlas-sdk";
import { platform, signal } from "nsh";
import { saved } from "../shared/saved";

export type Planned = Pick<CalendarEvent, "id" | "title" | "start" | "end" | "allDay" | "color">;
export const mac = platform.os === "macos";
/** 右边那一栏开着没有，记住。 */
export const beside = saved<boolean>("beside", false);
/** 还不知道是 `null`。 */
export const seen = signal<boolean | null>(null);
export const planned = signal<Planned[]>([]);
/** 读不出来时说为什么。 */
export const wrong = signal("");

let listening: Promise<() => void> | undefined;
let reads = 0;
/** 今天零点到明天零点。 */
async function read(): Promise<void> {
  const n = ++reads;
  const now = new Date();
  try {
    const found = await calendar.between(new Date(now).setHours(0, 0, 0, 0), new Date(now).setHours(24, 0, 0, 0));
    if (n === reads) planned.set(found);
  } catch (error) {
    if (!(error instanceof AtlasError && error.code === "system")) wrong.set(say("日程没有读出来", "Couldn’t load your events"));
  }
}
const connect = () =>
  (listening ??= calendar.onChanged((access) => {
    wrong.set("");
    seen.set(access.allowed);
    if (access.allowed) void read();
    else planned.set([]);
  }, () => { listening = undefined; wrong.set(say("日程没有读出来", "Couldn’t load your events")); }).catch((error: unknown) => {
    listening = undefined;
    wrong.set(error instanceof Error ? error.message : String(error));
    throw error;
  }));
/** 没问过就问，问过没答应的带去系统设置。 */
export async function allowEvents(): Promise<void> {
  await connect();
  const now = await calendar.access();
  if (now.asked && !now.allowed) await system.guide("calendar");
  else await calendar.allow();
}
/** 上次开着的，这次接着看；不问权限。 */
export const watchEvents = () => void connect().catch((error: unknown) => console.warn(String(error)));
/** 打开那一刻才问要不要给看日历。 */
export async function showBeside(on: boolean): Promise<void> {
  await beside.set(on);
  if (on) {
    await connect();
    if (!(await calendar.access()).asked) await calendar.allow();
    return;
  }
  const old = listening;
  listening = undefined;
  reads++;
  seen.set(null);
  planned.set([]);
  (await old)?.();
}
