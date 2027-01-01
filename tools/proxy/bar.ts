// 菜单栏图标：开着哪个写哪个。只在工具自己读过以后才写，别的软件后来改了这里不知道，所以说明里带上是几点读的。
import { type BarContent, type BarItem, type Proxy, say } from "atlas-sdk";

const LONG = 12;
export interface Seen { on: boolean; name?: string; address: string; at: number }
export const anyOn = (s: Proxy) => s.http.on || s.https.on || s.socks.on || s.pac.on;
export const addressOf = (s: Proxy) => (s.pac.on ? s.pac.url : [s.http, s.https, s.socks].filter((one) => one.on).map((one) => `${one.host}:${one.port}`)[0]) ?? "";
/** `null` 是还没读过。 */
export function barNow(seen: Seen | null, problem: string): BarContent {
  if (problem) return { tip: say(`无法读取代理设置：${problem}`, `Couldn’t read the proxy settings: ${problem}`) };
  if (!seen) return {};
  const time = new Date(seen.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (!seen.on) return { tip: say(`代理已关闭（${time} 读取）`, `Proxy off (checked at ${time})`), keep: true };
  const icon = { icon: "assets/on.svg" };
  const { name } = seen;
  return {
    parts: [icon, ...(name ? [{ text: name.length > LONG ? `${name.slice(0, LONG - 1)}…` : name }] : [])], small: icon, keep: true,
    tip: name ? say(`正在使用“${name}”（${time} 读取）`, `Using “${name}” (checked at ${time})`) : say(`代理已打开：${seen.address}，不在列表中（${time} 读取）`, `Proxy on: ${seen.address}, not in your list (checked at ${time})`),
  };
}
export const menuOf = (plans: { id: string; name: string; on: boolean }[], direct: boolean): BarItem[] => [
  { command: "toggle", symbol: "power" }, "-",
  ...(plans.length ? [...plans.slice(0, 20).map((one) => ({ id: `use ${one.id}`, title: one.name, symbol: "globe", on: one.on })), { id: "direct", title: say("直连，不使用代理", "Direct connection, no proxy"), symbol: "arrow.right", on: direct }, "-"] : []),
  { command: "list", title: say("切换代理…", "Switch proxy…"), symbol: "list.bullet" }, { command: "edit", title: say("添加代理…", "Add a proxy…"), symbol: "plus" },
];
