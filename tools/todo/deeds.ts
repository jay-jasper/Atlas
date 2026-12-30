// 对一件事能做的，右键菜单和键盘用同一份，写在一处才不会对不上。
import { copyText, say, toast, tools } from "atlas-sdk";
import { signal } from "nsh";
import type { MenuItem } from "nsh/desktop";
import { openSource } from "./inbox";
import type { Todo } from "./plan";
import { flip, isReminder } from "./reminders";
import { addList, change, lists, move, remove, today, tomorrow } from "./store";
import { eventText } from "./tell";
import { lengthText } from "./words";
import { plus } from "../shared/when";

export const CALENDAR = "atlas.calendar/month";
export const PICK = "atlas.notes/pick";
export const OPEN = "atlas.notes/open";
/** 现在能交给哪些工具。没装的不出现。 */
export const able = signal<string[]>([]);
export const look = () => void tools.can([CALENDAR, PICK, OPEN]).then((all) => able.set(all ?? []), (error: unknown) => console.warn(String(error)));
/** 交一句话给日历，用户在那边看过、按回车才写进去。 */
export async function toCalendar(t: Todo): Promise<void> {
  if (!(await tools.open(CALENDAR, { text: eventText(t) }))) toast(say("日历没有打开。从 Atlas 里再打开一次待办，就能放了", "Calendar didn’t open. Open To-do from Atlas again, then try once more"), true);
}

export const LENGTHS = [15, 30, 45, 60, 90, 120, 180];
export interface Deed { id: string; title: string; symbol: string; key?: string; part: number; run?: () => unknown; items?: { title: string; on: boolean; run: () => unknown }[] }
/** `dates` 打开它，光标放在“什么时候”里；`name` 给新清单起名字，起好了放进去。 */
export interface Ways { dates: (t: Todo) => void; name: (t: Todo) => void }
export function deedsOf(t: Todo, ways: Ways): Deed[] {
  const tick: Deed = { id: "tick", title: t.done === null ? say("做完了", "Mark as done") : say("还没做完", "Not done yet"), symbol: t.done === null ? "checkmark.circle" : "arrow.uturn.backward.circle", key: "space", part: 0, run: () => flip(t.id) };
  const copy: Deed = { id: "copy", title: say("复制", "Copy"), symbol: "doc.on.doc", key: "mod+c", part: 2, run: () => copyText(t.title) };
  if (isReminder(t.id)) return [tick, { id: "source", title: say("去提醒事项里改", "Edit in Reminders"), symbol: "checklist", part: 1, run: () => openSource(t) }, copy];
  const gone: Deed = { id: "drop", title: say("删掉", "Delete"), symbol: "trash", key: "backspace", part: 3, run: () => remove(t.id) };
  if (t.done !== null) return [tick, copy, gone];
  const to = (day: string | null) => () => move([t.id], { day });
  return [
    tick,
    { id: "today", title: say("今天", "Today"), symbol: "sun.max", key: "t", part: 1, run: to(today()) },
    { id: "tomorrow", title: say("明天", "Tomorrow"), symbol: "sunrise", key: "m", part: 1, run: to(tomorrow()) },
    { id: "earlier", title: say("提前一天", "A day earlier"), symbol: "arrow.left", key: "ctrl+[", part: 1, run: to(plus(t.day ?? today(), t.day ? -1 : 0)) },
    { id: "later", title: say("推后一天", "A day later"), symbol: "arrow.right", key: "ctrl+]", part: 1, run: to(plus(t.day ?? today(), 1)) },
    { id: "dates", title: say("选日子和几点", "Pick a day and time"), symbol: "calendar", key: "d", part: 1, run: () => ways.dates(t) },
    ...(t.day ? [{ id: "undated", title: say("不定日子", "No date"), symbol: "calendar.badge.minus", part: 1, run: to(null) }] : []),
    { id: "list", title: say("放进清单", "Put in a list"), symbol: "list.bullet", part: 2, items: [
      ...lists().map((name) => ({ title: name, on: t.list === name, run: () => change(t.id, { list: t.list === name ? "" : name }) })),
      { title: say("新建清单", "New list"), on: false, run: () => ways.name(t) },
    ] },
    { id: "length", title: say("要做多久", "How long"), symbol: "hourglass", part: 2, items: [
      ...LENGTHS.map((n) => ({ title: lengthText(n), on: t.minutes === n, run: () => change(t.id, { minutes: n }) })),
      { title: say("没想好", "Not sure"), on: t.minutes === null, run: () => change(t.id, { minutes: null }) },
    ] },
    ...(able().includes(CALENDAR) ? [{ id: "calendar", title: say("放进日历", "Add to Calendar"), symbol: "calendar.badge.plus", key: "c", part: 2, run: () => toCalendar(t) }] : []),
    copy, gone,
  ];
}
export const menuFor = (all: Deed[], run: (work: () => unknown) => void): MenuItem[] => all.flatMap((deed, i): MenuItem[] => [
  ...(i && deed.part !== all[i - 1]!.part ? [{ type: "separator" } as const] : []),
  deed.items ? { label: deed.title, symbol: deed.symbol, submenu: deed.items.map((one) => ({ label: one.title, checked: one.on, onSelect: () => run(one.run) })) }
    : { label: deed.title, symbol: deed.symbol, shortcut: deed.key, onSelect: () => run(deed.run!) },
]);
/** 建一个清单，把它放进去。 */
export const putInNew = async (id: string, name: string) => { await addList(name); await change(id, { list: name }); };
