// 谁正在用麦克风、摄像头、录屏、定位，和以前谁用过。记录页、小窗、菜单栏图标都看这一份。
import { db, notify, say, type Sensor, setting, system, why } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";

export type Kind = "mic" | "cam" | "scr" | "loc";
export interface Using {
  kind: Kind;
  id: string;
  name: string;
}
export type Live = Using & { from: number };
export interface Row extends Live {
  key: string;
  to: number | null;
}
/** 记录里一直用短的。 */
const KIND: Record<Sensor["kind"], Kind> = { microphone: "mic", camera: "cam", screen: "scr", location: "loc" };
export const now = signal<Live[]>([]);
export const problem = signal("");
/** 系统说过一次没有。Mac 只在有变化时才说，那之前不知道有没有应用正在用。 */
export const heard = signal(false);
export const changed = signal(0);
/** 用户说过"以后不用告诉我"的，写成 `mic com.app`。 */
export const trusted = saved<string[]>("trusted", []);
export const mark = (one: Using) => `${one.kind} ${one.id}`;
export const words = (kind: Kind) => ({ mic: say("麦克风", "microphone"), cam: say("摄像头", "camera"), scr: say("录屏", "screen recording"), loc: say("定位", "location") })[kind];
/** 拼进“正在使用……”里的说法。录屏前面加不了“使用”。 */
export const doing = (kind: Kind) => ({ mic: say("使用麦克风", "using the microphone"), cam: say("使用摄像头", "using the camera"), scr: say("录制屏幕", "recording the screen"), loc: say("使用定位", "using your location") })[kind];
export const did = (kind: Kind) => ({ mic: say("使用了麦克风", "used the microphone"), cam: say("使用了摄像头", "used the camera"), scr: say("录制了屏幕", "recorded the screen"), loc: say("使用了定位", "used your location") })[kind];
const ready = db.run([
  { sql: "CREATE TABLE IF NOT EXISTS used (key TEXT PRIMARY KEY, kind TEXT, id TEXT, name TEXT, since INTEGER, until INTEGER)" },
  // 上次没来得及记结束的，不知道用到几点
  { sql: "DELETE FROM used WHERE since < ?", params: [Date.now() - 30 * 86_400_000] },
]);
export type Tell = "both" | "all" | "none";
export const tell = () => (setting("tell") as Tell | undefined) ?? "both";
async function take(next: Using[]): Promise<void> {
  await ready;
  await trusted.ready;
  const same = (a: Using, b: Using) => a.kind === b.kind && a.id === b.id;
  const before = now();
  const added = next.filter((n) => !before.some((b) => same(b, n))).map((n) => ({ ...n, from: Date.now() }));
  const gone = before.filter((b) => !next.some((n) => same(b, n)));
  now.set([...before.filter((b) => !gone.includes(b)), ...added]);
  heard.set(true);
  problem.set("");
  await db.run([
    ...added.map((a) => ({ sql: "INSERT OR REPLACE INTO used (key, kind, id, name, since, until) VALUES (?, ?, ?, ?, ?, NULL)", params: [`${mark(a)} ${a.from}`, a.kind, a.id, a.name, a.from] })),
    ...gone.map((g) => ({ sql: "UPDATE used SET until = ? WHERE key = ?", params: [Date.now(), `${mark(g)} ${g.from}`] })),
  ]);
  for (const a of added) {
    if (tell() === "none" || trusted().includes(mark(a)) || (tell() === "both" && a.kind !== "mic" && a.kind !== "cam")) continue;
    void notify({ id: mark(a), title: say(`${a.name} 开始${doing(a.kind)}`, `${a.name} is ${doing(a.kind)}`), silent: true, command: "show" });
  }
  changed.update((n) => n + 1);
}
/** 一直听着。停了就说为什么，正在用的也不算数了。 */
export function follow(): void {
  const stopped = (reason: string) => { now.set([]); heard.set(false); problem.set(reason || say("监测已停止", "Monitoring stopped")); };
  system.onSensors((all) => void take(all.map((one) => ({ ...one, kind: KIND[one.kind] }))), (code) => stopped(why(code))).catch((error: Error) => stopped(error.message));
}

export const history = (most = 1000) => ready.then(() => db.query<Row>("SELECT key, kind, id, name, since AS \"from\", until AS \"to\" FROM used ORDER BY since DESC LIMIT ?", [most]));
export async function clear(): Promise<void> {
  await db.run([{ sql: "DELETE FROM used" }]);
  changed.update((n) => n + 1);
}
export const isLive = (r: Row) => now().some((u) => u.kind === r.kind && u.id === r.id && u.from === r.from);
const length = (s: number) => (s < 60 ? say(`${Math.round(s)} 秒`, `${Math.round(s)} s`) : s < 3600 ? say(`${Math.round(s / 60)} 分钟`, `${Math.round(s / 60)} min`) : say(`${(s / 3600).toFixed(1)} 小时`, `${(s / 3600).toFixed(1)} h`));
/** 几点用的，用了多久。 */
export const whenOf = (r: Row) => `${new Date(r.from).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}  ${isLive(r) ? say("正在使用", "now") : r.to ? length((r.to - r.from) / 1000) : say("结束时间未知", "end time unknown")}`;
/** 现在没有在用的，怎么说。 */
export const calm = () => problem() || (heard() ? say("没有应用在使用麦克风、摄像头或录制屏幕", "Nothing is using the microphone or camera, or recording the screen") : say("尚无变化。启动监测之前已在使用的应用不会显示", "No changes yet. Apps that were already using something before monitoring started aren’t shown"));
