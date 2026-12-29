// 一个场景是什么：什么时候用，变成什么样。这里只管写成话，不碰电脑。
import { say } from "atlas-sdk";

export type Kind = "front" | "running" | "display" | "power" | "network" | "time";
export interface Condition { kind: Kind; apps?: string[]; on?: boolean; network?: string; networkName?: string; from?: string; to?: string; days?: "all" | "work" | "rest" }
export interface Scene {
  id: string;
  name: string;
  on: boolean;
  /** 有一条对上就行。 */
  any: boolean;
  conditions: Condition[];
  /** 要改成什么：开关是 `on`、`off`，音量是 0 到 100，墙纸是路径。 */
  set: Record<string, string>;
  open: string[];
  /** 离开时退出它打开的应用。 */
  close: boolean;
}
export const KINDS: { value: Kind; title: string; symbol: string }[] = [
  { value: "display", title: say("外接显示器", "External display"), symbol: "display" },
  { value: "network", title: say("在某个网络", "On a network"), symbol: "wifi" },
  { value: "time", title: say("在某段时间", "Time of day"), symbol: "clock" },
  { value: "front", title: say("正在用某个应用", "An app is in front"), symbol: "macwindow" },
  { value: "running", title: say("某个应用开着", "An app is running"), symbol: "app.badge" },
  { value: "power", title: say("电源", "Power"), symbol: "powerplug" },
];
const clock = (text = "") => /^([01]?\d|2[0-3]):[0-5]\d$/.test(text);
export const complete = (c: Condition) => (c.kind === "front" || c.kind === "running" ? Boolean(c.apps?.length) : c.kind === "network" ? Boolean(c.network) : c.kind === "time" ? clock(c.from) && clock(c.to) : true);
/** 还缺什么。都填了是空的。 */
export const missing = (scene: Scene) => (!scene.name.trim() ? say("起个名字", "Give it a name") : !scene.conditions.every(complete) ? say("有条件还没填完", "A condition isn’t complete") : "");

export function sayCondition(c: Condition, app: (id: string) => string): string {
  const names = (c.apps ?? []).map(app).join(say("、", ", ")) || "…";
  const days = c.days === "work" ? say("工作日 ", "Weekdays ") : c.days === "rest" ? say("周末 ", "Weekends ") : "";
  switch (c.kind) {
    case "front": return say(`正在用 ${names}`, `${names} in front`);
    case "running": return say(`${names} 开着`, `${names} running`);
    case "display": return c.on === false ? say("没接显示器", "No external display") : say("接着显示器", "External display");
    case "power": return c.on === false ? say("用着电池", "On battery") : say("插着电源", "Plugged in");
    case "network": return say(`连着 ${c.networkName || "…"}`, `On ${c.networkName || "…"}`);
    case "time": return `${days}${c.from || "…"} – ${c.to || "…"}`;
  }
}
/** 这个场景会改哪些，一样一句。`name` 是开关的名字。 */
export function sayChanges(scene: Scene, name: (key: string) => string, app: (id: string) => string): string[] {
  return [
    ...Object.entries(scene.set).map(([key, value]) => key === "volume" ? say(`音量 ${value}%`, `Volume ${value}%`) : key === "wallpaper" ? say("换墙纸", "Wallpaper") : value === "on" ? say(`开 ${name(key)}`, `${name(key)} on`) : say(`关 ${name(key)}`, `${name(key)} off`)),
    ...scene.open.map((id) => say(`打开 ${app(id)}`, `Open ${app(id)}`)),
  ];
}
