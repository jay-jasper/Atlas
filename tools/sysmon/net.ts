// 按应用记用了多少网。要一直开着系统自带的 nettop，所以是用户打开才有的开关。
import { db, net, type NetUsage, say, setting, why } from "atlas-sdk";
import { effect, signal } from "nsh";
import { saved } from "../shared/saved";
import { add, dayOf, monthStart, type Use } from "./usage";

export const recording = () => setting("usage") === true;
/** 正在用网的，每秒多少。`null` 是还没听到第一次。 */
export const using = signal<Use[] | null>(null);
export const today = signal(new Map<string, Use>());
export const icons = saved<Record<string, string>>("icons", {});
export const stopped = signal("");
export const busy = (all: Use[]) => [...all].sort((a, b) => b.down + b.up - a.down - a.up);

let day = dayOf(new Date());
/** 还没写进数据库的，每分钟写一次。 */
let pending = new Map<string, Use>();
async function write(): Promise<void> {
  const [rows, on] = [[...pending.values()], day];
  pending = new Map();
  if (rows.length) await db.run(rows.map(({ app, down, up }) => ({
    sql: "INSERT INTO used (day, app, down, up) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (day, app) DO UPDATE SET down = down + ?3, up = up + ?4", params: [on, app, down, up],
  })));
}
async function take({ apps, seconds }: NetUsage): Promise<void> {
  using.set(apps.map(({ app, down, up }) => ({ app, down: down / seconds, up: up / seconds })));
  const date = dayOf(new Date());
  if (date !== day) {
    const old = write();
    day = date;
    today.set(new Map());
    await old;
  }
  pending = add(pending, apps);
  today.update((all) => add(all, apps));
}

const table = () => db.run([{ sql: "CREATE TABLE IF NOT EXISTS used (day TEXT, app TEXT, down REAL, up REAL, PRIMARY KEY (day, app))" }]);
/** 这个月各应用一共多少。 */
export async function month(): Promise<Use[]> {
  await table();
  await write();
  return await db.query("SELECT app, sum(down) AS down, sum(up) AS up FROM used WHERE day >= ? GROUP BY app", [monthStart(new Date(), Number(setting("day") ?? 1))]) as unknown as Use[];
}
export const since = async (app: string) => (await db.query<{ day: string | null }>("SELECT min(day) AS day FROM used WHERE app = ?", [app]))[0]?.day ?? "";
export const hosts = net.hosts;

let running: (() => void) | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
async function open(): Promise<void> {
  stopped.set("");
  await table();
  day = dayOf(new Date());
  await db.run([{ sql: "DELETE FROM used WHERE day < ?", params: [dayOf(new Date(Date.now() - 400 * 86_400_000))] }]);
  today.set(new Map((await db.query<{ app: string; down: number; up: number }>("SELECT app, down, up FROM used WHERE day = ?", [day])).map((use) => [use.app, use])));
  running = await net.onUsage((now) => {
    stopped.set("");
    if (Object.keys(now.icons).length) void icons.set({ ...icons(), ...now.icons });
    // 刚开始听的那一句只有图标
    if (now.seconds) void take(now);
  }, (code) => { using.set(null); stopped.set(why(code) || say("记录已停止", "Recording stopped")); });
  timer = setInterval(() => void write(), 60_000);
}
async function close(): Promise<void> {
  clearInterval(timer);
  const old = running;
  running = null;
  using.set(null);
  old?.();
  await write();
}
/** 开关拨一下就开始或停下。排着队做，拨得再快也不会开出两个。 */
export function record(): void {
  let turn = Promise.resolve();
  let was = false;
  effect(() => {
    const on = recording();
    if (on === was) return;
    was = on;
    turn = turn.then(on ? open : close).catch((error: unknown) => stopped.set(error instanceof Error ? error.message : String(error)));
  });
}
