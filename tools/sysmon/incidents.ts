// 出事时记下是谁。平时不列程序，越线十秒才列一次，所以几乎不多耗电。只存应用名和数字，留 24 小时。
import { db, say } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";
import { percent } from "./bar";
import type { Limits, Sample } from "./history";
import type { Row } from "./rows";
import { sizeText, speedText } from "../shared/units";
import { coresText, TIGHT } from "./verdict";

export type Cause = "cpu" | "memory" | "heat" | "disk";
export const CAUSES: Cause[] = ["memory", "cpu", "heat", "disk"];
export interface Who { name: string; icon: string; cpu: number; memory: number; write: number }
export interface Incident {
  /** 开始和结束，结束是 0 就是还没过去。 */
  at: number;
  until: number;
  cause: Cause;
  /** 那时最高（磁盘是最低）到多少。 */
  value: number;
  who: Who[];
}
const DAY = 24 * 60 * 60_000;
/** 越线多久才算，降下来多久才算过去。 */
const START = 10_000;
const END = 30_000;
/** 没设提醒线时用的线。 */
export function crossed(s: Sample, limits: Limits): Record<Cause, boolean> {
  return {
    cpu: s.cpu > (limits.cpu || 70),
    memory: s.memory.pressure >= 4,
    heat: s.heat !== null && s.heat > (limits.heat || 100),
    disk: s.size > 0 && s.free < (limits.free ? limits.free * 1e9 : TIGHT),
  };
}
export const valueOf = (cause: Cause, s: Sample) => (cause === "cpu" ? s.cpu : cause === "memory" ? (100 * s.memory.used) / Math.max(s.memory.all, 1) : cause === "heat" ? (s.heat ?? 0) : s.free);
const worse = (cause: Cause, a: number, b: number) => (cause === "disk" ? Math.min(a, b) : Math.max(a, b));

/** 看着每一样从什么时候越线、什么时候降下来。`begin` 是刚够十秒的，`end` 是刚过去的。 */
export function spotter() {
  const over = new Map<Cause, number>();
  const calm = new Map<Cause, number>();
  const open = new Map<Cause, Incident>();
  return {
    open: (cause: Cause) => open.get(cause),
    /** Atlas 重开以后接着上次没过去的那件，不另记一条。 */
    resume: (one: Incident) => void open.set(one.cause, one),
    see(s: Sample & { at: number }, limits: Limits): { begin: Incident[]; end: Incident[] } {
      const [begin, end]: [Incident[], Incident[]] = [[], []];
      const now = crossed(s, limits);
      for (const cause of CAUSES) {
        const one = open.get(cause);
        if (now[cause]) {
          calm.delete(cause);
          if (!over.has(cause)) over.set(cause, s.at);
          if (one) one.value = worse(cause, one.value, valueOf(cause, s));
          else if (s.at - over.get(cause)! >= START) {
            const fresh: Incident = { at: over.get(cause)!, until: 0, cause, value: valueOf(cause, s), who: [] };
            open.set(cause, fresh);
            begin.push(fresh);
          }
          continue;
        }
        over.delete(cause);
        if (!one) continue;
        if (!calm.has(cause)) calm.set(cause, s.at);
        if (s.at - calm.get(cause)! < END) continue;
        one.until = calm.get(cause)!;
        open.delete(cause);
        calm.delete(cause);
        end.push(one);
      }
      return { begin, end };
    },
  };
}
/** 这件事该怪谁，前三名。磁盘看谁写得多。 */
export function blame(cause: Cause, rows: Row[]): Who[] {
  const of = (row: Row) => (cause === "memory" ? row.memory : cause === "disk" ? row.write : row.cpu);
  return [...rows].filter((row) => of(row) > 0).sort((a, b) => of(b) - of(a)).slice(0, 3).map(({ name, face, cpu, memory, write }) => ({ name, icon: face, cpu, memory, write }));
}
/** 同一件事里看了几次：每个应用留最高的那次。 */
export function merged(cause: Cause, old: Who[], fresh: Who[]): Who[] {
  const of = (one: Who) => (cause === "memory" ? one.memory : cause === "disk" ? one.write : one.cpu);
  const all = new Map(old.map((one) => [one.name, one]));
  for (const one of fresh) if (!all.has(one.name) || of(one) > of(all.get(one.name)!)) all.set(one.name, one);
  return [...all.values()].sort((a, b) => of(b) - of(a)).slice(0, 3);
}
export const amount = (cause: Cause, one: Who) => (cause === "memory" ? sizeText(one.memory, 1024) : cause === "disk" ? say(`写入 ${speedText(one.write)}`, `writing ${speedText(one.write)}`) : coresText(one.cpu));
/** “Aurora 占了 1.3 个核心”，写在提醒里。没记到就是空的。 */
export function blamed(one: Incident | undefined): string {
  const first = one?.who[0];
  if (!one || !first) return "";
  const n = amount(one.cause, first);
  return one.cause === "memory" ? say(`${first.name} 占用最多，${n}`, `${first.name} uses the most, ${n}`) : one.cause === "disk" ? say(`${first.name} ${n}`, `${first.name} is ${n}`) : say(`${first.name} 占了 ${n}`, `${first.name} is using ${n}`);
}
export const titleOf = (one: Incident) =>
  ({
    cpu: say(`处理器曾达到 ${percent(one.value)}`, `CPU reached ${percent(one.value)}`), memory: say("内存严重不足", "Memory ran short"),
    heat: say(`处理器曾达到 ${Math.round(one.value)}°`, `CPU reached ${Math.round(one.value)}°`), disk: say(`磁盘空间仅剩 ${sizeText(one.value)}`, `Only ${sizeText(one.value)} of disk left`),
  })[one.cause];
/** 指着的那一刻正在出的事；几件一起时先说内存。 */
export const during = (all: Incident[], at: number, slack = 15_000): Incident | null => CAUSES.flatMap((cause) => all.filter((one) => one.cause === cause && at >= one.at - slack && at <= (one.until || Infinity) + slack))[0] ?? null;

/** 新的在前。 */
export const incidents = signal<Incident[]>([]);
/** 出过事的应用的图标，过了一天就不留。 */
export const faces = saved<Record<string, string>>("faces", {});
const write = (one: Incident) => db.run([
  { sql: "INSERT OR REPLACE INTO incidents (at, cause, until, value, who) VALUES (?, ?, ?, ?, ?)", params: [one.at, one.cause, one.until, one.value, JSON.stringify(one.who)] },
  { sql: "DELETE FROM incidents WHERE at < ? AND until > 0 AND until < ?", params: [Date.now() - DAY, Date.now() - DAY] },
]);
export async function keep(one: Incident, pictures: Record<string, string> = {}): Promise<void> {
  const all = [{ ...one }, ...incidents().filter((old) => old.at !== one.at || old.cause !== one.cause)].filter((old) => !old.until || old.until > Date.now() - DAY).sort((a, b) => b.at - a.at);
  incidents.set(all);
  await write(one);
  const wanted = new Set(all.flatMap((old) => old.who.map((who) => who.icon)));
  const had = faces();
  const next = Object.fromEntries([...wanted].flatMap((id) => (pictures[id] ?? had[id] ? [[id, (pictures[id] ?? had[id])!]] : [])));
  if (Object.keys(next).sort().join() !== Object.keys(had).sort().join()) await faces.set(next);
}
export async function recall(): Promise<Incident[]> {
  await db.run([{ sql: "CREATE TABLE IF NOT EXISTS incidents (at INTEGER, cause TEXT, until INTEGER, value REAL, who TEXT, PRIMARY KEY (at, cause))" }]);
  const rows = await db.query<{ at: number; cause: Cause; until: number; value: number; who: string }>("SELECT * FROM incidents WHERE until = 0 OR until > ? ORDER BY at DESC", [Date.now() - DAY]);
  const all = rows.map((row) => ({ ...row, who: JSON.parse(row.who) as Who[] }));
  incidents.set(all);
  return all;
}
