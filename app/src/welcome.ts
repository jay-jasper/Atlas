// 新手教程走到哪一步。每一步都能跳过；走完或关掉就不再自己出现，"关于"里能再看。
import { signal, Storage } from "nsh";
import { tools } from "./tools";

export const STEPS = ["hello", "look", "shortcut", "tools", "permissions", "try"] as const;
export type Step = (typeof STEPS)[number] | "over";
const KEY = "welcomed";

const current = signal<Step>("over");
export const welcomeStep = () => current();
export const welcoming = () => current() !== "over";

/** 最后一步让用户动手做的几件事，做到了就打勾。 */
export type Lesson = "open" | "search" | "home" | "clipboard";
const learned = signal<Lesson[]>([]);
export const knows = (lesson: Lesson) => learned().includes(lesson);
/** 用户做了这件事。不在教程那一步时不记。 */
export function learn(lesson: Lesson): void {
  if (current() === "try" && !knows(lesson)) learned.update((all) => [...all, lesson]);
}

/** 要不要从头走。等工具列表读好以后再问。 */
export const isNew = async () => !(await Storage.getItem(KEY)) && !tools().length;

export function goTo(step: Step): void {
  if (step === "hello") learned.set([]);
  current.set(step);
  if (step === "over") void Storage.setItem(KEY, "yes");
}
const beside = (by: number) => STEPS[STEPS.indexOf(current() as (typeof STEPS)[number]) + by];
export const nextStep = () => goTo(beside(1) ?? "over");
export const lastStep = () => goTo(beside(-1) ?? "hello");
