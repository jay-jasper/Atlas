// 右边那一栏里今天的日程。只读，只有打开那一栏才启动它的程序，也才问权限。
import { program, type Running, say } from "atlas-sdk";
import { platform, signal } from "nsh";
import { saved } from "../shared/saved";

export interface Planned { id: string; title: string; start: number; end: number; allDay: boolean; color: string }
type Message = { allowed?: boolean; asked?: boolean; events?: Planned[] };
export const mac = platform.os === "macos";
/** 右边那一栏开着没有，记住。 */
export const beside = saved<boolean>("beside", false);
/** 还不知道是 `null`。 */
export const seen = signal<boolean | null>(null);
const asked = signal(false);
export const planned = signal<Planned[]>([]);
/** 没启动起来时说为什么。 */
export const wrong = signal("");

let helper: Promise<Running> | undefined;
const connect = () =>
  (helper ??= program.start<Message>("agenda", ["stay"], {
    message(m) {
      wrong.set("");
      if (m.allowed !== undefined) { seen.set(m.allowed); asked.set(m.asked ?? true); }
      if (m.events) planned.set(m.events);
    },
    end: () => { helper = undefined; },
    keep: true,
  }).catch((error: unknown) => { helper = undefined; wrong.set(say("日程没有读出来", "Couldn’t load your events")); throw error; }));
const SETTINGS = "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Calendars";
/** 没问过就问，问过没答应的带去系统设置。 */
export async function allowEvents(): Promise<void> {
  if (asked() && seen() === false) return void (await program.json("todo", ["open", SETTINGS]));
  await (await connect()).send({ ask: true });
}
/** 上次开着的，这次接着看；不问权限。 */
export const watchEvents = () => void connect().catch((error: unknown) => console.warn(String(error)));
/** 打开那一刻才问要不要给看日历。 */
export async function showBeside(on: boolean): Promise<void> {
  await beside.set(on);
  if (on) return void (await (await connect()).send({ ask: true }));
  const old = helper;
  helper = undefined;
  seen.set(null);
  planned.set([]);
  await (await old)?.stop();
}
