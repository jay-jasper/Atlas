// 菜单栏：一根量条是今天做完了多少，旁边是还剩几件。不写标题，别人常在共享屏幕。
import { type BarContent, type BarItem, say } from "atlas-sdk";
import { momentOf, tally, type Todo } from "./plan";
import { timeText } from "./tell";

const MIN = 60_000;
/** 到点了、还没做的，一小时以后不再标红。 */
export const dueNow = (left: Todo[], now: number) => left.filter((t) => t.day !== null && t.time !== null && now >= momentOf(t.day, t.time) && now - momentOf(t.day, t.time) < 60 * MIN).at(-1);
/** 接下来该做的：到点的，再是今天最近的，再是没定几点的。 */
export const nextOf = (left: Todo[], day: string, now: number) => dueNow(left, now) ?? left.find((t) => t.day === day && t.time !== null && momentOf(t.day, t.time) > now) ?? left.find((t) => t.day === day && t.time === null) ?? left[0];
const brief = (title: string) => (title.length > 16 ? `${title.slice(0, 16)}…` : title);

export function barNow(all: Todo[], day: string, now: number): BarContent {
  const { left, done } = tally(all, day);
  if (!left.length) return done ? { parts: [{ symbol: "checkmark.circle" }], tip: say(`今天的都做完了，一共 ${done} 件`, `All ${done} done today`) } : { tip: say("今天没有要做的", "Nothing for today") };
  const [due, next] = [dueNow(left, now), nextOf(left, day, now)!];
  const when = next.time !== null && next.day === day ? `${timeText(next.time)} ` : "";
  return {
    alert: due !== undefined,
    parts: [{ meter: done / (done + left.length) }, { text: String(left.length), wide: "88" }],
    tip: due ? say(`到点了：${due.title}`, `Due: ${due.title}`) : say(`还剩 ${left.length} 件，下一件 ${when}${next.title}`, `${left.length} left. Next: ${when}${next.title}`),
  };
}
export function menuOf(all: Todo[], day: string, now: number): BarItem[] {
  const { left } = tally(all, day);
  const [due, next, late] = [dueNow(left, now), nextOf(left, day, now), left.filter((t) => t.day! < day)];
  const own: BarItem[] = [
    ...(next ? [{ id: `done ${next.id}`, title: say(`“${brief(next.title)}”做完了`, `“${brief(next.title)}” is done`), symbol: "checkmark.circle" }] : []),
    ...(due ? [{ id: `later ${due.id}`, title: say("推迟 10 分钟", "Put off for 10 minutes"), symbol: "clock.arrow.circlepath" }] : []),
    ...(late.length ? [{ id: "late", title: say(`过期的 ${late.length} 件都挪到今天`, `Move ${late.length} late to today`), symbol: "tray.and.arrow.down" }] : []),
  ];
  return [{ command: "new", symbol: "plus.circle" }, { command: "inbox", symbol: "tray.and.arrow.down" }, "-", ...own, ...(own.length ? ["-"] : []), { command: "desk", symbol: "calendar.day.timeline.left" }, { command: "inbox-list", symbol: "tray" }];
}
