// 找到的文件怎么分、能腾出多少、多久没动、怎么说。
import { say } from "atlas-sdk";

export interface One {
  path: string;
  size: number;
  /** 移走能腾出多少。 */
  frees: number;
  /** 上次修改，毫秒。 */
  changed: number;
  /** 在别处还有一个名字（硬链接），移走不腾空间，也不给勾。 */
  tied: boolean;
  /** 和别的文件共用一块空间（APFS 克隆），能腾出多少说不准。 */
  shared: boolean;
  /** 上次打开、放进这个文件夹。系统没记就没有。 */
  opened?: number | null;
  added?: number | null;
}
export interface Group { id: number; size: number; files: One[] }
export type Picked = Record<string, true>;

/** 能不能勾：一组里至少留一份。 */
export const canPick = (group: Group, file: One, picked: Picked) => !file.tied && (picked[file.path] === true || group.files.filter((one) => !picked[one.path]).length > 1);
/** 每组最多能腾出多少：留着最不占地方的那份。 */
export const spare = (group: Group) => group.files.reduce((sum, one) => sum + one.frees, 0) - (group.files.some((one) => one.tied) ? 0 : Math.min(...group.files.map((one) => one.frees)));
/** 每组留最早的一份，别的勾上。共用空间的勾了也腾不出什么，不替用户勾。 */
export function keepOldest(groups: Group[]): Picked {
  const out: Picked = {};
  for (const { files } of groups) {
    const [keep] = [...files].sort((a, b) => Number(b.tied) - Number(a.tied) || a.changed - b.changed || a.path.length - b.path.length);
    for (const one of files) if (one !== keep && !one.tied && !one.shared) out[one.path] = true;
  }
  return out;
}
/** 移走了的拿掉，只剩一份的组也不用再列。 */
export const without = (groups: Group[], gone: Picked) => groups.map((group) => ({ ...group, files: group.files.filter((one) => !gone[one.path]) })).filter((group) => group.files.length > 1);

const DAY = 86_400_000;
/** 最近一次碰它是什么时候，是打开、修改，还是放进来。 */
export function last(one: Pick<One, "opened" | "changed" | "added">): { kind: "opened" | "changed" | "added"; at: number } | null {
  const all = (["opened", "changed", "added"] as const).flatMap((kind) => (one[kind] ? [{ kind, at: one[kind] }] : []));
  return all.sort((a, b) => b.at - a.at)[0] ?? null;
}
export type By = "size" | "idle";
/** 够大、够久没动的。不知道多久的，只在不限时间时出现。 */
export function wanted(all: One[], { least, days, by }: { least: number; days: number; by: By }, now = Date.now()): One[] {
  const when = (one: One) => last(one)?.at ?? now;
  return all.filter((one) => one.size >= least && (!days || (last(one) !== null && now - when(one) >= days * DAY))).sort((a, b) => (by === "idle" ? when(a) - when(b) : 0) || b.size - a.size);
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function dateOf(at: number): string {
  const d = new Date(at);
  return say(`${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`, `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`);
}
export function lastText(one: One): string {
  const found = last(one);
  if (!found) return say("不知道上次什么时候用过", "Last use unknown");
  const date = dateOf(found.at);
  return { opened: say(`上次打开 ${date}`, `Opened ${date}`), changed: say(`上次修改 ${date}`, `Modified ${date}`), added: say(`放进来 ${date}`, `Added ${date}`) }[found.kind];
}
export function idleText(one: One, now = Date.now()): string {
  const found = last(one);
  if (!found) return "";
  const days = Math.max(0, Math.floor((now - found.at) / DAY));
  const long = days < 60 ? say(`${days} 天没动`, `${days} ${days === 1 ? "day" : "days"} untouched`) : days < 730 ? say(`${Math.round(days / 30.4)} 个月没动`, `${Math.round(days / 30.4)} months untouched`) : say(`${Math.floor(days / 365.25)} 年没动`, `${Math.floor(days / 365.25)} years untouched`);
  return one.opened ? long : say(`${long}，有没有打开过不知道`, `${long.replace(" untouched", "")}, opens not recorded`);
}
export const tilde = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");
