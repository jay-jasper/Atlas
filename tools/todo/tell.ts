// 几点怎么写，交给日历的怎么说。不碰数据库。
import { look } from "atlas-sdk";
import type { Todo } from "./plan";
import { dateOf, readEvent } from "../shared/when";

export const timeText = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
/** 交给日历的一句话，日历用同一套办法认回来。没定日子的只有标题。 */
export function eventText(t: Pick<Todo, "title" | "day" | "time" | "minutes">, now = new Date()): string {
  if (!t.day) return t.title;
  const end = t.time === null ? null : Math.min(1439, t.time + (t.minutes ?? 60));
  const clock = t.time === null ? "" : `${timeText(t.time)}-${timeText(end!)}`;
  const friendly = [dateOf(t.day).toLocaleDateString(look().chinese ? "zh-CN" : "en-US", { month: look().chinese ? "long" : "short", day: "numeric" }), clock, t.title].filter(Boolean).join(" ");
  // 太远或过去的，不写年份会认成别的日子
  return readEvent(friendly, now).day === t.day ? friendly : [t.day, clock, t.title].filter(Boolean).join(" ");
}
