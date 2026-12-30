// 每次量完记一笔各项多大，和以前比什么变大了。只记编号、大小和时间；文件夹的编号里有名字，打乱了再记。
import { say } from "atlas-sdk";
import type { Found } from "./data";

/** 一项多大，有几处没让看。没让看的处数不一样就不能比。 */
export type Size = [own: number, shut: number];
export interface Past {
  at: number;
  /** 当时的单子和权限。单子换了，剩下的那几项说的就不是同一回事。 */
  edition: string;
  access: boolean;
  sizes: Record<string, Size>;
  /** 当时没量到的，不能当成没有。 */
  blind: string[];
}
export interface Memory { salt: string; all: Past[] }
export type Since = "last" | "week" | "month";

const DAY = 86_400_000;
/** 差得比这少的不提。 */
export const NOTABLE = 50_000_000;

/** 认得出的项编号是我们起的，照记；`at.` 后面是路径，和这台电脑自己的一串随机字混在一起打乱。 */
export function idOf(id: string, salt: string): string {
  if (!id.startsWith("at.")) return id;
  let [a, b] = [0x811c9dc5, 0x1b873593];
  for (const letter of salt + id) {
    const code = letter.codePointAt(0)!;
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x5bd1e995);
    b ^= b >>> 15;
  }
  return `at.${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

/** 留多少：最近 3 次都留；再往前两周内一天一次，更早的一周一次，满 70 天的不要。最多二十来次。 */
export function thin(all: Past[], now = Date.now()): Past[] {
  const seen = new Set<string>();
  return [...all].sort((a, b) => b.at - a.at).filter((one, i) => {
    const days = (now - one.at) / DAY;
    const slot = days < 14 ? `d${Math.floor(one.at / DAY)}` : `w${Math.floor(one.at / DAY / 7)}`;
    const keep = i < 3 || (days < 70 && !seen.has(slot));
    if (keep) seen.add(slot);
    return keep;
  });
}

/** 和哪一次比。一周前、一个月前取离得最近的那次，差太远就没有。 */
export function pastOf(all: Past[], since: Since, before: number, edition: string): Past | undefined {
  const fits = all.filter((one) => one.at < before && one.edition === edition);
  if (since === "last") return fits.sort((a, b) => b.at - a.at)[0];
  const [want, from, to] = since === "week" ? [7, 5, 20] : [30, 21, 70];
  const off = (one: Past) => Math.abs((before - one.at) / DAY - want);
  return fits.filter((one) => before - one.at >= from * DAY && before - one.at < to * DAY).sort((a, b) => off(a) - off(b))[0];
}

export interface Change { item: Found; before: number; now: number; by: number }
/** 变大最多的在前。`unsure` 是上次没量到、或者这次和上次看到的地方不一样多的，没法比。 */
export function changes(items: Found[], past: Past, access: boolean, salt: string): { grown: Change[]; shrunk: Change[]; unsure: number; same: number } {
  const out = { grown: [] as Change[], shrunk: [] as Change[], unsure: 0, same: 0 };
  for (const item of items) {
    // 零碎的那些加起来是哪几个，每次都不一样
    if (item.own === undefined || item.id === "rest") continue;
    const id = idOf(item.id, salt);
    // 当时看得到却没有它，就是那时还没有；卷是问系统的，没有可能是没问到
    const old = past.sizes[id] ?? (past.blind.includes(id) || past.access !== access || id.startsWith("volume.") ? undefined : ([0, item.shut ?? 0] as Size));
    if (!old || old[1] !== (item.shut ?? 0)) {
      out.unsure++;
      continue;
    }
    const change = { item, before: old[0], now: item.own, by: item.own - old[0] };
    if (Math.abs(change.by) < NOTABLE) out.same++;
    else (change.by > 0 ? out.grown : out.shrunk).push(change);
  }
  out.grown.sort((a, b) => b.by - a.by);
  out.shrunk.sort((a, b) => a.by - b.by);
  return out;
}

export function momentOf(at: number, now = Date.now()): string {
  const [d, today] = [new Date(at), new Date(now)];
  const clock = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (d.toDateString() === today.toDateString()) return say(`今天 ${clock} `, `today at ${clock}`);
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
  return say(` ${d.getMonth() + 1} 月 ${d.getDate()} 日 ${clock} `, `${month} ${d.getDate()} at ${clock}`);
}
