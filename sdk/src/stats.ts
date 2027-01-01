// 这台电脑现在怎样：处理器、内存、网速、温度、谁最忙，和网络好不好。都要 `system.read`。从 `system`、`net`、`processes` 里用。
import { call } from "./host";
import { type Job, job, listen } from "./job";

export interface Stats {
  /** 百分比，和每个核心各多少。 */
  cpu: { all: number; cores: number[] };
  /** 字节。`pressure` 是系统说的内存压力：1 正常，2 有点紧，4 很紧。 */
  memory: { used: number; all: number; compressed: number; swap: number; pressure: number };
  /** 每秒读写多少字节。 */
  disk: { read: number; write: number };
  /** 每秒收发多少字节。 */
  network: { down: number; up: number };
  /** 启动盘。刚开始听时系统还没算好，是 `null`。 */
  space: { free: number; size: number } | null;
  /** 百分比。 */
  gpu: number | null;
  /** 处理器最热的一处，摄氏度。 */
  heat: number | null;
  /** 整机多少瓦。 */
  power: number | null;
  /** 每个风扇的转速。 */
  fans: number[];
  battery: BatteryStats | null;
  /** 在局域网里的地址。 */
  address: string | null;
  /** 接着的各块硬盘。 */
  disks: { name: string; free: number; size: number }[] | null;
  /** 谁最忙。应用的进程全给，别的只给最忙的。`failed` 是这次没列成。 */
  programs: { programs: BusyProgram[]; apps: BusyApp[]; /** 按 `BusyApp.icon`，第一次见到时才给。 */ icons: Record<string, string>; failed?: undefined } | { failed: string };
}
export type StatKind = keyof Stats;
export interface BatteryStats {
  level?: number;
  cycles: number;
  /** 设计能用多少次。 */
  most?: number;
  heat?: number;
  /** 正的是充进去，负的是用掉。 */
  watts: number;
  /** 现在充满和新的时候各能装多少 mAh。 */
  full?: number;
  first?: number;
  /** 充电器多少瓦。 */
  adapter?: number;
  plugged: boolean;
  charging: boolean;
  /** 还要几分钟充满或用完。 */
  left?: number;
}
export interface BusyProgram {
  pid: number;
  /** 什么时候启动的。编号会给别的程序重用，两个一起才认得准。 */
  started: string;
  /** 一个核心是 100。 */
  cpu: number;
  memory: number;
  /** 是用户自己的，而且能动：系统和 Atlas 的不算。 */
  mine: boolean;
  name: string;
  /** 替哪个应用干活，是它的进程号；0 是不属于应用。 */
  app: number;
  /** 每秒往磁盘写多少。 */
  write: number;
}
export interface BusyApp {
  pid: number;
  started: string;
  mine: boolean;
  name: string;
  icon: string;
}
/** 一个蓝牙设备。 */
export interface Gadget {
  name: string;
  /** 耳机的左、右、盒各多少；普通设备只有一个，`part` 是空的。 */
  parts: { part: "" | "left" | "right" | "case"; level: number }[];
  charging: boolean;
}
/** 量一次网络得到的。没有的就是没量到。 */
export interface NetCheck {
  /** 连着网。 */
  up: boolean;
  /** Wi-Fi 开着没有，只在没连上时说。 */
  radio?: boolean;
  wifi?: boolean;
  /** 信号，dBm，越接近 0 越好。 */
  signal?: number;
  /** 到路由器来回多少毫秒。 */
  router?: number;
  /** 外面通不通：`login` 要先登录，`dns` 查不到网址，`web` 出得去但网页打不开。 */
  outer?: "ok" | "login" | "dns" | "web" | "down";
  /** 到外面来回多少毫秒。 */
  delay?: number;
  /** 手机热点这类按流量算的。 */
  costly?: boolean;
}
/** 每秒多少比特；`delay` 是毫秒，`used` 是一共用了多少字节。 */
export interface NetSpeed {
  down: number;
  up: number;
  delay?: number;
  used?: number;
}
export interface NetUsage {
  /** 这几秒里各收发了多少字节。 */
  apps: { app: string; down: number; up: number }[];
  /** 应用的图标，第一次见到时才给。 */
  icons: Record<string, string>;
  /** 是几秒里的；0 是刚开始听，只有图标。 */
  seconds: number;
}

/**
 * 一直听电脑现在怎样，返回停下用的。`every` 是几秒一次，最快 1；`slower` 是其中几样不用那么勤，几秒才重读一次。
 * 几个工具同时听只量一份。屏幕黑着、锁着、半天没人碰时，Atlas 会自己放慢，也不列程序。
 */
export const stats = <K extends StatKind>(kinds: readonly K[], options: { every: number; slower?: Partial<Record<K, number>> }, heard: (now: Pick<Stats, K>) => void, onEnd?: (why: string) => void) =>
  listen<Pick<Stats, K>>("system.stats", { kinds, ...options }, heard, onEnd);
/** 这台电脑读得到哪几样，例如台式机没有 `battery`。 */
export const kinds = () => call<StatKind[]>("system.kinds");
/** 电池还剩多少容量，和系统说的状态：`normal` 或 `service`。没有电池是空的。读一次要一会儿，别常读。 */
export const batteryHealth = () => call<{ percent?: number; state?: "normal" | "service" | (string & {}) }>("system.batteryHealth");
/** 蓝牙的耳机、键盘、鼠标还剩多少电，最多等 6 秒。第一次用时系统会问能不能用蓝牙。 */
export const devices = () => call<Gadget[]>("system.devices");

/** 网络好不好，四秒量一次：信号、到路由器、到外面。 */
export const onCheck = (heard: (now: NetCheck) => void, onEnd?: (why: string) => void) => listen("net.onCheck", {}, heard, onEnd);
/** 测速，最多 15 秒：Mac 用系统自带的，Windows 连苹果的测速服务器。能 `stop()`。快的网会用掉几百兆甚至上 GB，只有用户刚用过这个工具才行。 */
export const speed = (): Job<NetSpeed> => job("net.speed", {});
/** 每个应用用了多少网，五秒说一次。只有 Mac。 */
export const onUsage = (heard: (now: NetUsage) => void, onEnd?: (why: string) => void) => listen("net.onUsage", {}, heard, onEnd);
/** 这个应用现在连着哪些地址，`app` 是 `onUsage` 里的名字。 */
export const hosts = (app: string) => job<{ address: string; port: string; /** 查不到是空的。 */ name: string; count: number }[]>("net.hosts", { app });

type One = { pid: number; started: string };
/** 请它退出。`app` 是整个应用，和按 ⌘Q 一样（Windows 上是关掉它的全部窗口），它还能问要不要保存。最多等三秒，还在就是 `false`。系统和 Atlas 的不给动。要 `processes.end`。 */
export const quit = (one: One & { app?: boolean }, force = false) => call<boolean>("processes.quit", { pid: one.pid, started: one.started, app: one.app, force });
/** 让这几个进程让着别的程序跑，或者放回来；它们自己退了也就没了。返回动了几个。要 `processes.end`。 */
export const slow = (all: One[], on: boolean) => call<number>("processes.slow", { all: all.map(({ pid, started }) => ({ pid, started })), on });
