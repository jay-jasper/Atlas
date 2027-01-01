// 菜单栏图标：开着哪套写哪套，右键一套一项。
import { type BarContent, type BarItem, say } from "atlas-sdk";

const LONG = 12;
interface Plan { id: string; name: string; on: boolean }
export function barNow(plans: Plan[]): BarContent {
  const on = plans.filter((one) => one.on).map((one) => one.name);
  const first = on[0];
  if (!first) return { tip: plans.length ? say("没有打开 Hosts 方案", "No hosts sets are on") : say("还没有 Hosts 方案", "No hosts sets yet"), keep: true };
  const icon = { icon: "assets/on.svg" };
  const text = `${first.length > LONG ? `${first.slice(0, LONG - 1)}…` : first}${on.length > 1 ? ` +${on.length - 1}` : ""}`;
  return { parts: [icon, { text }], small: icon, tip: say(`已打开：${on.join("、")}`, `On: ${on.join(", ")}`), keep: true };
}
export const menuOf = (plans: Plan[]): BarItem[] => [
  { command: "toggle", symbol: "power" }, "-",
  ...(plans.length ? [...plans.slice(0, 20).map((one) => ({ id: `flip ${one.id}`, title: one.name, symbol: "network", on: one.on })), "-"] : []),
  { command: "list", title: say("选择方案…", "Choose sets…"), symbol: "list.bullet" }, { command: "edit", title: say("新建方案…", "New set…"), symbol: "plus" }, { command: "backups", title: say("恢复备份…", "Restore a backup…"), symbol: "clock.arrow.circlepath" },
];
