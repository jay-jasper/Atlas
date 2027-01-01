// 菜单栏图标：旁边能写用户挑的那个脚本输出的第一行，默认不写。工具闲了就停，所以内容都留着。
import { type BarContent, type BarItem, say } from "atlas-sdk";
import type { Header } from "./header";

/** 写在图标旁的那个脚本，和它上次的结果。 */
export interface Beside {
  path: string;
  title: string;
  text: string;
  /** 什么时候运行的，还没运行过是 0。 */
  at: number;
  /** 上次没成，为什么。 */
  failed?: string;
}
const ICON = { icon: "assets/bar.svg" };
const LONG = 24;
const MOST = 10;
/** 第一行有字的，太长就截断。 */
export function firstLine(text: string): string {
  const line = text.split("\n").map((one) => one.trim()).find(Boolean) ?? "";
  return [...line].length > LONG ? `${[...line].slice(0, LONG).join("")}…` : line;
}
/** 点一下就要能跑完：运行前要问、要填的不行。 */
export const fitsBar = (one: Pick<Header, "confirm" | "arguments">) => !one.confirm && one.arguments.every((a) => a.optional);

export function barNow(one: Beside | null, busy: boolean): BarContent {
  if (!one) return { keep: true, busy, tip: say("脚本", "Scripts") };
  // 没成的时候不写上次的，免得当成现在的
  if (one.failed !== undefined) return { keep: true, busy, tip: `${one.title}\n${one.failed}`, parts: [ICON, { symbol: "exclamationmark.triangle" }] };
  const at = new Date(one.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return { keep: true, busy, tip: one.at ? `${one.title}\n${say(`${at} 更新`, `Updated at ${at}`)}` : one.title, parts: [ICON, ...(one.text ? [{ text: one.text }] : [])] };
}
/** 用得多的在前，一样多的照原来的先后。 */
export const byUse = <T extends { path: string }>(all: T[], uses: Record<string, number>) => [...all].sort((a, b) => (uses[b.path] ?? 0) - (uses[a.path] ?? 0));
export const menuOf = (all: { id: string; title: string }[]): BarItem[] => [
  ...all.slice(0, MOST).map((one) => ({ id: `run ${one.id}`, title: one.title, symbol: "terminal" })), "-",
  { command: "list", title: say("查看全部", "Show all"), symbol: "list.bullet" }, { command: "result", symbol: "text.quote" }, { command: "new", symbol: "plus" },
];
