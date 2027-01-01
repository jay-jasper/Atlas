// “系统数据”拆开以后：分成几段、各占多少、怎么说。
import { say } from "atlas-sdk";
import { platform } from "nsh";

export const windows = () => platform.os === "windows";
/** 第二页叫什么。Windows 的“存储”里没有“系统数据”这一项。 */
export const inside = () => (windows() ? say("空间占用情况", "What’s taking up space") : say("系统数据的内容", "What’s in System Data"));

export const KINDS = ["cache", "logs", "system", "sim", "dev", "pkg", "vm", "model", "backup", "app", "other"] as const;
export type Kind = (typeof KINDS)[number];
/** 可以放心清、要你判断、别动；`unknown` 是没认出是谁的。 */
export type Side = "free" | "judge" | "keep" | "unknown";
export const SIDES: Side[] = ["free", "judge", "keep", "unknown"];
export interface Found {
  id: string;
  kind: Kind;
  level: "free" | "judge" | "keep";
  name: string;
  /** 是什么，谁的。 */
  what: string;
  /** 能不能动，去哪动。 */
  how: string;
  paths: string[];
  /** 量不到的没有，原因在 `why`。 */
  size?: number;
  why?: string;
  /** 自己一共多大，和别的项共用的也算；有几处没让看。和以前比时用。 */
  own?: number;
  shut?: number;
  /** 有的地方没让看，实际更大。 */
  more?: boolean;
  /** 最近一次改动。 */
  touched?: number;
  /** 里面最大的几个。 */
  parts?: { path: string; size: number }[];
  command?: string;
  /** 清理页里的哪一项。 */
  clean?: string;
}
export const sideOf = (one: Pick<Found, "kind" | "level">): Side => (one.kind === "other" ? "unknown" : one.level);
export const sum = (all: Pick<Found, "size">[]) => all.reduce((total, one) => total + (one.size ?? 0), 0);

export interface Group { kind: Kind; items: Found[]; size: number }
/** 一类一段，里面从大到小。没量完时各段的先后不动，免得边看边跳；没认出来的总在最后。 */
export function groups(all: Found[], { side, text, done }: { side?: Side; text: string; done: boolean }): Group[] {
  const wanted = text.trim().toLowerCase();
  const fits = all.filter((one) => one.size !== undefined && (!side || sideOf(one) === side) && [one.name, one.what, ...one.paths].some((words) => words.toLowerCase().includes(wanted)));
  const out = KINDS.map((kind) => {
    const items = fits.filter((one) => one.kind === kind).sort((a, b) => b.size! - a.size!);
    return { kind, items, size: sum(items) };
  }).filter((group) => group.items.length);
  return done ? out.sort((a, b) => Number(a.kind === "other") - Number(b.kind === "other") || b.size - a.size) : out;
}

const DAY = 86_400_000;
export function ago(at: number, now = Date.now()): string {
  const days = Math.floor((now - at) / DAY);
  return days < 1 ? say("今天有更改", "Changed today") : days < 60 ? say(`${days} 天未更改`, `Unchanged for ${days} ${days === 1 ? "day" : "days"}`) : days < 730 ? say(`${Math.round(days / 30)} 个月未更改`, `Unchanged for ${Math.round(days / 30)} months`) : say(`${Math.floor(days / 365)} 年未更改`, `Unchanged for ${Math.floor(days / 365)} years`);
}
export const clockOf = (at: number) => `${new Date(at).getHours()}:${String(new Date(at).getMinutes()).padStart(2, "0")}`;
export const tilde = (path: string) => path.replace(/^(\/Users\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/, "~");
