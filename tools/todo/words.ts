// 日期、几点、多久一次，写成人看的。
import { look, say } from "atlas-sdk";
import { today } from "./store";
import type { Todo } from "./plan";
import { dateOf, plus, type Repeat } from "../shared/when";
import { timeText } from "./tell";

export { timeText };

const inWords = (day: string, how: Intl.DateTimeFormatOptions) => dateOf(day).toLocaleDateString(look().chinese ? "zh-CN" : "en-US", how);
export const longDay = (day: string) => inWords(day, { month: "long", day: "numeric", weekday: "long", ...(day.slice(0, 4) === today().slice(0, 4) ? {} : { year: "numeric" }) });
export const dayText = (day: string) =>
  day === today() ? say("今天", "Today") : day === plus(today(), 1) ? say("明天", "Tomorrow") : day === plus(today(), -1) ? say("昨天", "Yesterday")
  : inWords(day, { month: look().chinese ? "long" : "short", day: "numeric", weekday: "short", ...(day.slice(0, 4) === today().slice(0, 4) ? {} : { year: "numeric" }) });
export const lateDays = (day: string) => Math.round((dateOf(today()).getTime() - dateOf(day).getTime()) / 86_400_000);
export const REPEATS: Repeat[] = ["", "day", "workday", "week", "month"];
export const repeatName = (repeat: Repeat) => ({ "": say("不重复", "Once"), day: say("每天", "Daily"), workday: say("工作日", "Weekdays"), week: say("每周", "Weekly"), month: say("每月", "Monthly") })[repeat];
export function repeatText(t: Pick<Todo, "repeat" | "day"> & { first?: string | null }): string {
  const day = t.first ?? t.day;
  if (!day || !t.repeat) return "";
  if (t.repeat === "week") return say(`每${inWords(day, { weekday: "short" })}`, `Every ${inWords(day, { weekday: "long" })}`);
  if (t.repeat === "month") return say(`每月 ${dateOf(day).getDate()} 号`, `Monthly on day ${dateOf(day).getDate()}`);
  return t.repeat === "day" ? say("每天", "Every day") : say("工作日", "Weekdays");
}
/** 例如“明天 15:00，每周二”。 */
export const whenText = (t: Pick<Todo, "repeat" | "day" | "time"> & { first?: string | null }) =>
  [t.day ? `${dayText(t.day)}${t.time === null ? "" : ` ${timeText(t.time)}`}` : say("没定日子", "No date"), repeatText(t)].filter(Boolean).join(say("，", ", "));
/** 多长：“45 分钟”“1.5 小时”。 */
export const lengthText = (minutes: number) => (minutes < 60 ? say(`${minutes} 分钟`, `${minutes} min`) : minutes % 30 ? say(`${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`, `${Math.floor(minutes / 60)} h ${minutes % 60} min`) : say(`${minutes / 60} 小时`, `${minutes / 60} h`));
