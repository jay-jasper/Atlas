// 菜单栏图标：几个会话在等你（橙）、出错（红）、做完没看（绿）；中键直接去最该看的那个。
import { type BarContent, type BarItem, type BarPart, changeSetting, menuBar, say, setting } from "atlas-sdk";
import { effect } from "nsh";
import { lookOf, next, type Seen, type Session } from "./flow";
import { jump, problem, seen, sessions } from "./sessions";

const ICON: BarPart = { icon: "assets/bar.svg" };
const SHOWN = [["waiting", "orange"], ["failed", "red"], ["done", "green"]] as const;
export function barNow(all: Session[], viewed: Seen, wrong = ""): BarContent {
  if (wrong) return { parts: [ICON, { symbol: "exclamationmark.triangle" }], tip: wrong };
  const count = (state: string) => all.filter((one) => lookOf(one, viewed) === state).length;
  const parts = SHOWN.flatMap(([state, color]): BarPart[] => (count(state) ? [{ text: String(count(state)), color }] : []));
  const lines = [
    [count("waiting"), say(`${count("waiting")} 个正在等待你`, `${count("waiting")} waiting for you`)], [count("failed"), say(`${count("failed")} 个出错`, `${count("failed")} with an error`)],
    [count("done"), say(`${count("done")} 个已完成，未查看`, `${count("done")} done, not viewed`)], [count("working"), say(`${count("working")} 个运行中`, `${count("working")} working`)],
  ].flatMap(([n, text]) => (n ? [String(text)] : []));
  const tip = lines.length ? `${say("AI 会话", "AI sessions")}\n${lines.join("\n")}` : all.length ? say("所有 AI 会话均已查看", "All AI sessions viewed") : say("没有打开的 AI 会话", "No AI sessions open");
  return parts.length ? { parts: [ICON, ...parts], small: parts[0], tip } : { tip };
}
export const menuOf = (awake: boolean, some: boolean): BarItem[] => [
  { command: "go", symbol: "arrow.up.forward", off: !some }, { command: "list", symbol: "list.bullet" }, "-",
  { id: "awake", title: say("AI 运行时防止电脑睡眠", "Keep awake while AI is working"), symbol: "cup.and.saucer", on: awake }, { command: "setup", symbol: "link" },
];
export function keepBar(): void {
  menuBar.onMiddle(() => { const one = next(sessions(), seen()); return one && jump(one.id); });
  menuBar.onItem((id) => (id === "awake" ? changeSetting("awake", setting("awake") !== true) : undefined));
  effect(() => { if (menuBar.on()) menuBar.set(barNow(sessions(), seen(), problem())); });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(setting("awake") === true, next(sessions(), seen()) !== undefined)); });
}
