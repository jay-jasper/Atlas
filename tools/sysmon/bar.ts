// 菜单栏图标里放哪几样、写成什么。只算内容，画由 Atlas 画。
import { type BarItem, type BarPart, say } from "atlas-sdk";
import { sizeText, speedText } from "../shared/units";
import { type Battery, cells, type Limits, over, type Timed } from "./history";

export type Item = "cpu" | "network" | "memory" | "heat" | "gpu" | "power" | "fan" | "disk" | "free" | "battery" | "left";
export type Style = "meter" | "text" | "graph" | "lines";
/** 一样东西和它的样子，例如 `cpu.meter`。 */
export type Piece = `${Item}.${Style}`;
/** 慢的几样，和 `system.stats` 里的名字一样；读不到的不列。 */
export type Slow = "gpu" | "heat" | "power" | "fans" | "battery";

/** 一个图标里最多放几样，再多菜单栏就放不下了。 */
export const MOST = 6;
/** 网速单独的那个图标，编号在清单里。 */
export const NET = "net";
export const STANDARD = "cpu.meter cpu.text network.lines";
export const ITEMS: Record<Item, { name: () => string; styles: Style[]; slow?: Slow }> = {
  cpu: { name: () => say("处理器", "CPU"), styles: ["meter", "text", "graph"] },
  network: { name: () => say("网速", "Network"), styles: ["lines"] },
  memory: { name: () => say("内存", "Memory"), styles: ["meter", "text"] },
  gpu: { name: () => say("显卡", "GPU"), styles: ["meter", "text", "graph"], slow: "gpu" },
  heat: { name: () => say("温度", "Temperature"), styles: ["text"], slow: "heat" },
  power: { name: () => say("整机功率", "Power"), styles: ["text"], slow: "power" },
  fan: { name: () => say("风扇", "Fan"), styles: ["text"], slow: "fans" },
  battery: { name: () => say("电量", "Battery"), styles: ["meter", "text"], slow: "battery" },
  left: { name: () => say("电池还能用多久", "Battery time left"), styles: ["text"], slow: "battery" },
  disk: { name: () => say("磁盘读写", "Disk activity"), styles: ["lines"] },
  free: { name: () => say("磁盘剩余", "Free space"), styles: ["text"] },
};
export const itemOf = (piece: Piece) => piece.split(".")[0] as Item;
export const styleOf = (piece: Piece) => piece.split(".")[1] as Style;

/** 读设置里存的。认不得的、重复的、放不下的去掉。 */
export function readPieces(text: unknown): Piece[] {
  const all = String(text ?? STANDARD).split(" ").filter((one) => ITEMS[itemOf(one as Piece)]?.styles.includes(styleOf(one as Piece)));
  return [...new Set(all as Piece[])].slice(0, MOST);
}

/** 短的写法：三位数字以内，后面一个字母。 */
export function short(bytes: number): string {
  const [n, unit] = bytes < 999_500 ? [bytes / 1e3, "K"] : bytes < 999.5e6 ? [bytes / 1e6, "M"] : bytes < 999.5e9 ? [bytes / 1e9, "G"] : [bytes / 1e12, "T"];
  return `${unit !== "K" && n < 9.95 ? n.toFixed(1) : Math.round(n)} ${unit}`;
}
export const percent = (n: number) => `${Math.round(n)}%`;
const giga = (bytes: number) => {
  const n = bytes / 1024 ** 3;
  return `${n < 99.95 ? n.toFixed(1) : Math.round(n)} G`;
};
const two = (n: number) => String(n).padStart(2, "0");
/** 几小时几分。 */
export const time = (m: number) => (m < 60 ? say(`${m} 分钟`, `${m} min`) : say(`${Math.floor(m / 60)} 小时 ${m % 60} 分`, `${Math.floor(m / 60)} h ${m % 60} min`));
export const state = (b: Battery) => (b.charging ? (b.left ? say(`${time(b.left)}后充满`, `Full in ${time(b.left)}`) : say("正在充电", "Charging")) : b.plugged ? say("插着电，没有在充", "Plugged in, not charging") : b.left ? say(`还能用 ${time(b.left)}`, `${time(b.left)} left`) : say("用电池", "On battery"));
/** 量条在屏幕上最多能分出 28 格，差不到一格的不用重画。 */
const step = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 28) / 28;
/** 曲线 24 格，一共最近一分钟。 */
const graph = (live: Timed[], of: (s: Timed) => number | null) => cells(live, of, 24, 2500).map((v) => step((v ?? 0) / 100));
export const used = (s: Timed) => s.memory.used / Math.max(s.memory.all, 1);

/** 画成什么。没读到的是 `null`，先不放。`wide` 是最宽会写成什么，数字变长时左边别人的图标不动。 */
export function partOf(piece: Piece, live: Timed[], limits: Limits): BarPart | null {
  const now = live.at(-1);
  if (!now) return null;
  const line = over(now, limits);
  const text = (value: string | null, wide: string, alert = false): BarPart | null => (value === null ? null : { text: value, wide, alert });
  const style = styleOf(piece);
  switch (itemOf(piece)) {
    case "cpu": return style === "text" ? text(percent(now.cpu), "100%", line.cpu) : style === "graph" ? { graph: graph(live, (s) => s.cpu), alert: line.cpu } : { meter: step(now.cpu / 100), alert: line.cpu };
    case "gpu": return now.gpu === null ? null : style === "text" ? text(percent(now.gpu), "100%") : style === "graph" ? { graph: graph(live, (s) => s.gpu) } : { meter: step(now.gpu / 100) };
    case "memory": return style === "text" ? text(giga(now.memory.used), "88.8 G", line.memory) : { meter: step(used(now)), alert: line.memory };
    case "network": return { lines: [`↑ ${short(now.up)}`, `↓ ${short(now.down)}`], wide: "↓ 888 M" };
    case "disk": return { lines: [say(`读 ${short(now.read)}`, `R ${short(now.read)}`), say(`写 ${short(now.write)}`, `W ${short(now.write)}`)], wide: say("写 888 M", "W 888 M") };
    case "heat": return text(now.heat === null ? null : `${Math.round(now.heat)}°`, "100°", line.heat);
    case "power": return text(now.power === null ? null : `${Math.round(now.power)} W`, "888 W");
    case "fan": return text(now.fans.length ? String(Math.max(...now.fans)) : null, "8888");
    case "battery": return now.battery?.level === undefined ? null : style === "text" ? text(percent(now.battery.level), "100%") : { meter: step(now.battery.level / 100) };
    // 插着电没在充、系统还没算出来的时候没有这个数
    case "left": return text(now.battery?.left ? `${Math.floor(now.battery.left / 60)}:${two(now.battery.left % 60)}` : null, "88:88");
    case "free": return text(now.size > 0 ? short(now.free) : null, "888 M", line.free);
  }
}
/** 越线时跟在数字前面的名字，例如 `Aurora 134%`。名字太长的截短，菜单栏地方小。 */
export function culprit(name: string, cpu: number): BarPart {
  const letters = [...name];
  return { text: `${letters.length > 10 ? `${letters.slice(0, 9).join("")}…` : name} ${percent(cpu)}`, alert: true };
}
/** 右键菜单。网络、电源、蓝牙都在监控台里，不占地方；搜索里仍找得到。 */
export const menuOf = (quietUntil: string | null): BarItem[] => [
  { command: "processes", title: say("谁最忙", "What’s busiest"), symbol: "flame" }, { command: "desk", title: say("打开监控台", "Open the monitor desk"), symbol: "macwindow" }, "-",
  { id: "bar", title: say("菜单栏显示什么…", "What the menu bar shows…"), symbol: "menubar.rectangle" },
  { id: "quiet", title: quietUntil ? say(`${quietUntil} 以前不提醒`, `No alerts until ${quietUntil}`) : say("一小时内别提醒", "No alerts for an hour"), symbol: quietUntil ? "bell.slash.fill" : "bell.slash", on: quietUntil !== null },
];
/** 一样东西现在多少，写成一句。 */
export function said(item: Item, s: Timed): string {
  if (item === "left") return s.battery ? state(s.battery) : "";
  const value = {
    battery: percent(s.battery?.level ?? 0),
    cpu: percent(s.cpu), gpu: percent(s.gpu ?? 0), memory: sizeText(s.memory.used, 1024), heat: `${Math.round(s.heat ?? 0)}°`, power: `${Math.round(s.power ?? 0)} W`,
    network: `↓ ${speedText(s.down)}  ↑ ${speedText(s.up)}`, fan: say(`${Math.max(0, ...s.fans)} 转`, `${Math.max(0, ...s.fans)} rpm`),
    disk: say(`读 ${speedText(s.read)}，写 ${speedText(s.write)}`, `read ${speedText(s.read)}, write ${speedText(s.write)}`), free: sizeText(s.free),
  }[item];
  return `${ITEMS[item].name()} ${value}`;
}

export interface Eyes {
  /** 几个大窗口、面板开着。 */
  desk: number;
  glance: number;
  setup: number;
  /** 几处要看程序列表。 */
  list: number;
  /** 出事了，要看一眼是谁。 */
  proof?: number;
}
/** 现在要多勤快：快的几秒一次，慢的每样几秒一次，程序列表几秒一次。没写的不读。 */
export function planOf(eyes: Eyes, bar: Piece[], heatLimit: boolean) {
  const every = (seconds: number) => ({ gpu: seconds, heat: seconds, power: seconds, fans: seconds });
  const shown = bar.flatMap((piece) => ITEMS[itemOf(piece)].slow ?? []);
  return {
    every: eyes.desk || eyes.glance ? 1 : eyes.setup || bar.length ? 2 : 10,
    slow: {
      gpu: 60, battery: 60, // 首页卡片上有
      ...(heatLimit ? { heat: 60 } : {}),
      ...Object.fromEntries(shown.map((name) => [name, name === "battery" ? 30 : 5])),
      ...(eyes.setup ? every(5) : {}),
      ...(eyes.glance ? { ...every(2), address: 10, disks: 60 } : {}),
      ...(eyes.desk ? every(1) : {}),
      ...(eyes.glance || eyes.desk ? { battery: 5 } : {}),
    } as Record<string, number>,
    list: eyes.list || eyes.proof ? 3 : 0,
  };
}
