// “只在……才做”：触发以后再看一眼电脑现在的情形，全都对上才做。这里只管判断和写成话，不碰电脑。
import { say } from "atlas-sdk";
import { complete, type Condition } from "./scenes";

/** 比场景的条件多两样：认某一块屏，认星期几。 */
export interface Only extends Omit<Condition, "days"> {
  /** 哪块屏；不写是随便哪块外接的。 */
  screen?: string;
  screenName?: string;
  days?: "all" | "work" | "rest" | "pick";
  /** 星期几，1 是周一，7 是周日。`days` 是 `pick` 时看它。 */
  week?: number[];
}
/** 触发那一刻的情形，本地程序给的。没有的、`null` 的都是没读到。 */
export interface State {
  plugged?: boolean | null;
  displays?: { id: string; name: string; inside: boolean }[] | null;
  front?: string | null;
  running?: string[] | null;
  network?: string | null;
}
export const DAYS = [say("周一", "Mon"), say("周二", "Tue"), say("周三", "Wed"), say("周四", "Thu"), say("周五", "Fri"), say("周六", "Sat"), say("周日", "Sun")];

const minute = (text = "") => { const [h, m] = text.split(":").map(Number) as [number, number]; return h * 60 + m; };
const weekday = (at: Date) => at.getDay() || 7;
function dayFits(c: Only, day: number): boolean {
  switch (c.days ?? "all") {
    case "work": return day <= 5;
    case "rest": return day > 5;
    case "pick": return (c.week ?? []).includes(day);
    default: return true;
  }
}
const allDay = (c: Only) => !c.from?.trim() && !c.to?.trim();
export function inTime(c: Only, at: Date): boolean {
  const day = weekday(at);
  if (allDay(c)) return dayFits(c, day);
  if (!filled(c)) return false;
  const [from, to, now] = [minute(c.from), minute(c.to), at.getHours() * 60 + at.getMinutes()];
  if (from <= to) return now >= from && now < to && dayFits(c, day);
  // 过夜的：后半夜算前一天
  return now >= from ? dayFits(c, day) : now < to && dayFits(c, day === 1 ? 7 : day - 1);
}
/** 填完了没有。 */
export const filled = (c: Only): boolean =>
  c.kind === "time" ? (allDay(c) ? (c.days ?? "all") !== "all" : complete(c as Condition)) && (c.days !== "pick" || Boolean(c.week?.length)) : complete(c as Condition);

export function sayOnly(c: Only, app: (id: string) => string): string {
  const names = (c.apps ?? []).map(app).join(say("、", ", ")) || "…";
  switch (c.kind) {
    case "power": return c.on === false ? say("仅在使用电池时", "Only on battery") : say("仅在接通电源时", "Only when plugged in");
    case "time": return say(`仅在${spaced(sayTime(c))}`, `Only ${sayTime(c)}`);
    case "display": {
      const which = c.screen ? c.screenName || "…" : say("外接显示器", "an external display");
      return c.on === false ? say(`仅在未连接 ${which} 时`, `Only without ${which}`) : say(`仅在连接 ${which} 时`, `Only with ${which}`);
    }
    case "network": return say(`仅在连接 ${c.networkName || "…"} 时`, `Only on ${c.networkName || "…"}`);
    case "front": return say(`仅在使用 ${names} 时`, `Only while using ${names}`);
    case "running": return say(`仅在 ${names} 运行时`, `Only while ${names} is open`);
  }
}
/** 前面是汉字，数字开头的空一格。 */
const spaced = (text: string) => (/^\d/.test(text) ? ` ${text}` : text);
function sayTime(c: Only): string {
  const days = c.days === "work" ? say("工作日", "weekdays") : c.days === "rest" ? say("周末", "weekends") : c.days === "pick" ? [...(c.week ?? [])].sort((a, b) => a - b).map((d) => DAYS[d - 1]).join(say("、", ", ")) || "…" : "";
  return [days, allDay(c) ? "" : `${c.from || "…"} – ${c.to || "…"}`].filter(Boolean).join(" ") || "…";
}
/** 没对上的，一条一句为什么；全对上是空的。没读到的也算没对上，并且说是没读到。 */
export function unmet(all: Only[], state: State | null | undefined, at: Date, app: (id: string) => string): string[] {
  return all.map((c) => why(c, state ?? {}, at, app)).filter(Boolean);
}
function why(c: Only, state: State, at: Date, app: (id: string) => string): string {
  if (!filled(c)) return say("有一个附加条件未填写完整", "a condition isn’t complete");
  const wanted = c.on !== false;
  switch (c.kind) {
    case "power":
      if (state.plugged == null) return say("无法读取电源状态", "the power state couldn’t be read");
      return state.plugged === wanted ? "" : wanted ? say("未接通电源", "the Mac isn’t plugged in") : say("已接通电源", "the Mac is plugged in");
    case "time": return inTime(c, at) ? "" : say(`当时不在${spaced(sayTime(c))}`, `it wasn’t ${sayTime(c)}`);
    case "display": {
      if (state.displays == null) return say("无法读取已连接的显示器", "the connected displays couldn’t be read");
      const which = c.screen ? c.screenName || say("该显示器", "that display") : say("外接显示器", "an external display");
      if (state.displays.some((d) => (c.screen ? d.id === c.screen : !d.inside)) === wanted) return "";
      return wanted ? say(`未连接 ${which}`, `${which} isn’t connected`) : say(`已连接 ${which}`, `${which} is connected`);
    }
    case "network": {
      const name = c.networkName || say("该网络", "that network");
      if (state.network == null) return say("未连接网络，或无法读取网络", "there’s no network, or it couldn’t be read");
      return state.network === c.network ? "" : say(`未连接 ${name}`, `the Mac isn’t on ${name}`);
    }
    case "front":
      if (state.front == null) return say("无法读取正在使用的应用", "the app in front couldn’t be read");
      return c.apps!.includes(state.front) ? "" : say(`未在使用 ${c.apps!.map(app).join("、")}`, `${c.apps!.map(app).join(", ")} isn’t in front`);
    case "running":
      if (state.running == null) return say("无法读取正在运行的应用", "the open apps couldn’t be read");
      return c.apps!.some((id) => state.running!.includes(id)) ? "" : say(`${c.apps!.map(app).join("、")} 未运行`, `${c.apps!.map(app).join(", ")} isn’t open`);
  }
}

/** 运行记录里的一条。 */
export interface Done {
  at: number;
  name: string;
  ok: boolean;
  text: string;
  /** 触发了，但附加条件没对上，所以没做。 */
  skip?: boolean;
  /** 连着几次都是同一个原因。 */
  times?: number;
}
/** 记一条。同一条自动化连着因为同一个原因没做，合成一条，不把别的挤掉。 */
export function noted(log: Done[], one: Done): Done[] {
  const n = log.findIndex((old) => old.name === one.name);
  const old = log[n];
  if (one.skip && old?.skip && old.text === one.text) return [{ ...one, times: (old.times ?? 1) + 1 }, ...log.slice(0, n), ...log.slice(n + 1)];
  return [one, ...log].slice(0, 300);
}
