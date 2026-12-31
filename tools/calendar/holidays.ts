// 放假安排：国务院发的通知，由 NateScarlet/holiday-cn 整理成表。随包带今明两年的，没联网也看得到；联网时再看有没有变。
// 表来自 https://github.com/NateScarlet/holiday-cn，Copyright (c) 2019 NateScarlet，MIT 许可证，见 docs/NOTICES.md。
import { saved } from "../shared/saved";

export interface Holiday { off: boolean; name: string }
/** 按日期，例如 `2026-01-01`。 */
export type Holidays = Record<string, Holiday>;
/** 一段一项：从几号到几号，休还是班，哪个节。 */
const PACKED: Record<number, string> = {
  // https://www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm
  2026: "0101-0103休元旦 0104班元旦 0214班春节 0215-0223休春节 0228班春节 0404-0406休清明节 0501-0505休劳动节 0509班劳动节 0619-0621休端午节 0920班国庆节 0925-0927休中秋节 1001-1007休国庆节 1010班国庆节",
  // https://www.gov.cn/zhengce/zhengceku/202611/content_7085102.htm
  2027: "0101-0103休元旦 0131班春节 0205-0213休春节 0214班春节 0403-0405休清明节 0501-0505休劳动节 0508班劳动节 0609休端午节 0915休中秋节 0926班国庆节 1001-1007休国庆节 1009班国庆节",
};
const two = (n: number) => String(n).padStart(2, "0");
export const dateKey = (y: number, m: number, d: number) => `${y}-${two(m)}-${two(d)}`;
export function unpack(year: number, text: string): Holidays {
  const all: Holidays = {};
  for (const part of text.split(" ")) {
    const [, from = "", to = from, kind, name = ""] = /^(\d{4})(?:-(\d{4}))?(休|班)(.+)$/.exec(part) ?? [];
    if (!from) continue;
    const at = (day: string) => Date.UTC(year, Number(day.slice(0, 2)) - 1, Number(day.slice(2)));
    for (let day = at(from); day <= at(to); day += 86_400_000) all[new Date(day).toISOString().slice(0, 10)] = { off: kind === "休", name };
  }
  return all;
}
/** 下载来的那份。不是这一年的、读不懂的、空的都不要，免得盖掉好的。 */
export function parse(text: string, year: number): Holidays | null {
  try {
    const { year: of, days } = JSON.parse(text) as { year?: unknown; days?: { date?: unknown; isOffDay?: unknown; name?: unknown }[] };
    if (of !== year || !Array.isArray(days)) return null;
    const all = Object.fromEntries(days.flatMap((d) => (typeof d?.date === "string" && typeof d.isOffDay === "boolean" ? [[d.date, { off: d.isOffDay, name: String(d.name ?? "") }]] : [])));
    return Object.keys(all).length ? all : null;
  } catch {
    return null;
  }
}

/** 下载过的，和什么时候下的。 */
const got = saved<Record<number, { at: number; days: Holidays }>>("holidays", {});
const packed = new Map<number, Holidays>();
/** 手上有的：下载过的在前，没有就用随包带的。不等网络。 */
export function holidays(year: number): Holidays {
  const fresh = got()[year]?.days;
  if (fresh) return fresh;
  if (!packed.has(year)) packed.set(year, PACKED[year] ? unpack(year, PACKED[year]) : {});
  return packed.get(year)!;
}
const asked = new Set<number>();
/** 七天看一次有没有变，这次打开只问一回。问不到就算了，用手上的。 */
export async function refresh(year: number, now = Date.now()): Promise<void> {
  try {
    await got.ready;
    if (asked.has(year) || now - (got()[year]?.at ?? 0) < 7 * 86_400_000) return;
    asked.add(year);
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 15_000);
    const answer = await fetch(`https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${year}.json`, { signal: stop.signal }).finally(() => clearTimeout(timer));
    const days = answer.ok ? parse(await answer.text(), year) : null;
    if (days) await got.set({ ...got(), [year]: { at: now, days } });
  } catch (error) {
    console.warn(String(error));
  }
}
