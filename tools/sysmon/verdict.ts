// 第一眼那句话：谁在拖慢电脑。只说看得见的（谁、占多少、多久），不猜原因。
import { say } from "atlas-sdk";
import { sizeText } from "../shared/units";
import type { Sample } from "./history";
import type { Row } from "./rows";

export type Trouble = "memory" | "hog" | "busy" | "heat" | "disk" | "fine";
export interface Verdict {
  kind: Trouble;
  /** 说的是谁；太热、磁盘快满这类说不出是谁的没有。 */
  row?: Row;
  /** 从什么时候开始的。 */
  since: number;
}
/** 换一句话要连着多久都这样，免得来回闪。 */
export const HOLD = 10_000;
/** 一个应用占到多少算占满：至少一整个核心，核心多的电脑要占到八分之一。 */
export const hogLine = (cores: number) => Math.max(100, cores * 12.5);
const HOT = 100;
/** 没设提醒线时，磁盘剩不到这么多算快满。 */
export const TIGHT = 10e9;

/** 这一刻最要紧的一件：内存很紧，有谁一直占满，都在忙，太热，磁盘快满，都没事。 */
export function judge(s: Sample, rows: Row[], limits: { heat: number; free: number }, slowed: (id: string) => boolean = () => false): { kind: Trouble; row?: Row } {
  const top = (of: (row: Row) => number) => rows.reduce<Row | undefined>((best, row) => (!best || of(row) > of(best) ? row : best), undefined);
  const busiest = top((row) => row.cpu);
  if (s.memory.pressure >= 4) return { kind: "memory", row: top((row) => row.memory) };
  // 放慢了的让着别人，不算它拖慢
  const hog = rows.filter((row) => row.cpu >= hogLine(s.cores.length) && !slowed(row.id)).sort((a, b) => b.cpu - a.cpu)[0];
  if (hog) return { kind: "hog", row: hog };
  if (s.cpu >= 80) return { kind: "busy", row: busiest };
  if (s.heat !== null && s.heat >= (limits.heat || HOT)) return { kind: "heat", row: busiest };
  if (s.size > 0 && s.free < Math.max(limits.free * 1e9, TIGHT)) return { kind: "disk" };
  return { kind: "fine", row: busiest };
}
/** 换话要稳：新的一件连着十秒才说，走了也再等十秒。同一件事里数字一直是新的。 */
export function steady() {
  let now: Verdict | null = null;
  let next: { key: string; since: number } | null = null;
  // 没事时最忙的是谁一直在换，不算换了一件
  const key = (one: { kind: Trouble; row?: Row }) => (one.kind === "hog" ? `hog ${one.row!.id}` : one.kind);
  return (found: { kind: Trouble; row?: Row }, at: number, rows: Row[] = []): Verdict => {
    if (!now || key(found) === key(now)) {
      next = null;
      return (now = { ...found, since: now?.since ?? at });
    }
    if (next?.key !== key(found)) next = { key: key(found), since: at };
    if (at - next.since >= HOLD) {
      const { since } = next;
      next = null;
      return (now = { ...found, since });
    }
    const old: Row | undefined = now.row;
    const fresh = old && rows.find((row) => row.id === old.id);
    // 说的那个已经退了，就别再等
    if (old && !fresh && rows.length && now.kind === "hog") return (now = { ...found, since: next.since });
    return (now = { ...now, row: fresh ?? old });
  };
}

/** 占了几个核心：`1.3 个核心`。不到十分之一的写百分比。 */
export const coresText = (cpu: number) => (cpu < 9.5 ? say(`一个核心的 ${Math.round(cpu)}%`, `${Math.round(cpu)}% of a core`) : say(`${(cpu / 100).toFixed(1)} 个核心`, `${(cpu / 100).toFixed(1)} cores`));
/** 数字前面空一格，汉字前面不空。 */
const gap = (cpu: number) => (cpu < 9.5 ? "" : " ");
/** 不到一分钟的不写：刚打开时不知道它已经忙了多久。 */
export function lasting(ms: number): string {
  const m = Math.floor(ms / 60_000);
  return m < 1 ? "" : m < 60 ? say(`，已经 ${m} 分钟`, ` for ${m} min`) : say(`，已经 ${Math.floor(m / 60)} 小时 ${m % 60} 分`, ` for ${Math.floor(m / 60)} h ${m % 60} min`);
}
export interface Told { title: string; note: string; /** 是坏消息。 */ bad: boolean }
export function words(v: Verdict, s: Sample & { at: number }): Told {
  const { kind, row } = v;
  const long = lasting(s.at - v.since);
  const free = say(`剩余 ${sizeText(s.free)}`, `${sizeText(s.free)} left`);
  if (kind === "hog") return { bad: true, title: say(`${row!.name} 在拖慢电脑`, `${row!.name} is slowing things down`), note: say(`占用 ${coresText(row!.cpu)}${long}`, `Using ${coresText(row!.cpu)}${long}`) };
  if (kind === "memory") return { bad: true, title: say("内存严重不足", "Memory is running out"), note: row ? say(`${row.name} 占用最多，${sizeText(row.memory, 1024)}${long}`, `${row.name} uses the most, ${sizeText(row.memory, 1024)}${long}`) : say(`关闭几个应用可以加快速度${long}`, `Quitting a few apps will help${long}`) };
  if (kind === "busy") return { bad: true, title: say("处理器很忙", "The CPU is busy"), note: row ? say(`最忙的是 ${row.name}，占用${gap(row.cpu)}${coresText(row.cpu)}`, `${row.name} is busiest, using ${coresText(row.cpu)}`) : say(`总占用 ${Math.round(s.cpu)}%${long}`, `${Math.round(s.cpu)}% in total${long}`) };
  if (kind === "heat") return { bad: true, title: say(`处理器很热，${Math.round(s.heat ?? 0)}°`, `The CPU is hot, ${Math.round(s.heat ?? 0)}°`), note: row ? say(`最忙的是 ${row.name}，占用${gap(row.cpu)}${coresText(row.cpu)}`, `${row.name} is busiest, using ${coresText(row.cpu)}`) : say("近期负载较高", "It has been under heavy load") };
  if (kind === "disk") return { bad: true, title: say("磁盘空间即将用尽", "The disk is nearly full"), note: free };
  return { bad: false, title: say("一切正常", "All good"), note: row && row.cpu >= 1 ? say(`最忙的是 ${row.name}，占用${gap(row.cpu)}${coresText(row.cpu)}`, `${row.name} is busiest, using ${coresText(row.cpu)}`) : say("没有占用过高的应用", "No apps are using too much") };
}
