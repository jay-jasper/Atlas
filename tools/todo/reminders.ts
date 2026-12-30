// 系统“提醒事项”里没做完的，和待办排在一起，能打勾。只看不存，也不同步；它自己会提醒，这里不再说一遍。
import { program, say } from "atlas-sdk";
import { LATER, type Todo } from "./plan";
import { all, allow as ask, type Item, tick, turn as set, wanted } from "./remind";
import { todos, toggle } from "./store";

export { allowed, connect, mac, trouble, wanted } from "./remind";
const MARK = "reminder ";
export const isReminder = (id: string) => id.startsWith(MARK);
const todoOf = (one: Item & { done?: number }): Todo => ({
  ...LATER, id: MARK + one.id, title: one.title || say("没有名字", "Untitled"), day: one.day ?? null, time: one.time ?? null, repeat: "", first: null, note: null, noteTitle: "",
  done: one.done ?? null, made: one.made, changed: 0, told: null, list: one.list, memo: one.notes, source: "app:com.apple.reminders", sourceName: say("提醒事项", "Reminders"),
});
export const reminders = (): Todo[] => (wanted() ? all().map(todoOf) : []);
const open = (link: string) => program.json("todo", ["open", link]);
export const allow = () => ask(open);
export const turn = (on: boolean) => set(on, open);
/** 自己的和提醒事项里的，一起。 */
export const everything = () => [...todos(), ...reminders()];
export const flip = (id: string) => (isReminder(id) ? tick(id.slice(MARK.length)) : toggle(id));
