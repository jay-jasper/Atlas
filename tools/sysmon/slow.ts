// “让它慢点”：把一个应用的全部进程放到系统的后台那一档，它让着别的程序跑；随时能放回来，它自己退了也就没了。
import { program, say, toast } from "atlas-sdk";
import { saved } from "../shared/saved";
import type { Row } from "./rows";

export interface Slowed { id: string; name: string; /** 编号和启动时间。 */ parts: [number, string][] }
export const slowed = saved<Slowed[]>("slowed", []);
export const isSlow = (id: string) => slowed().some((one) => one.id === id);
const ask = (how: "on" | "off", parts: [number, string][]) => program.json<number>("sysmon", ["slow", how, ...parts.flatMap(([pid, started]) => [String(pid), started])], { seconds: 10 });
const partsOf = (row: Row) => row.parts.map((p): [number, string] => [p.pid, p.started]);

export async function slowDown(row: Row): Promise<void> {
  if (!(await ask("on", partsOf(row)))) throw new Error(say(`没能让 ${row.name} 慢下来`, `Couldn’t slow ${row.name} down`));
  await slowed.set([...slowed().filter((one) => one.id !== row.id), { id: row.id, name: row.name, parts: partsOf(row) }]);
  toast(say(`${row.name} 会让着别的程序跑`, `${row.name} now yields to everything else`));
}
export async function speedUp(id: string): Promise<void> {
  const one = slowed().find((old) => old.id === id);
  if (!one) return;
  await ask("off", one.parts);
  await slowed.set(slowed().filter((old) => old.id !== id));
}
/** 停用或删掉这个工具以前，全部放回来。 */
export async function freeAll(): Promise<void> {
  await slowed.ready;
  for (const one of slowed()) await speedUp(one.id);
}
let following = false;
/** 列程序时顺便看看：放慢的应用又开了新的进程，跟着放慢；整个退了的，不再列着。 */
export async function follow(rows: Row[]): Promise<void> {
  if (following || !slowed().length) return;
  following = true;
  try {
    const next: Slowed[] = [];
    for (const one of slowed()) {
      const row = rows.find((r) => r.id === one.id);
      // 不是应用的，闲下来就不在列表里了，看不出它还在不在
      if (!row) { if (!one.id.startsWith("app ")) next.push(one); continue; }
      const fresh = partsOf(row).filter(([pid, started]) => !one.parts.some((old) => old[0] === pid && old[1] === started));
      if (fresh.length) await ask("on", fresh);
      next.push(fresh.length ? { ...one, parts: partsOf(row) } : one);
    }
    if (JSON.stringify(next) !== JSON.stringify(slowed())) await slowed.set(next);
  } catch (error) {
    console.warn(String(error));
  }
  following = false;
}
