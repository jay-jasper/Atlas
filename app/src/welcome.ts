// 第一次打开时走到哪一步。每一步都能跳过；已经装了工具的不再走。
import { signal, Storage } from "nsh";
import { tools } from "./tools";

export type Step = "shortcut" | "tools" | "permissions" | "tips" | "over";
const ORDER: Step[] = ["shortcut", "tools", "permissions", "tips", "over"];
const KEY = "welcomed";

const current = signal<Step>("over");
export const welcomeStep = () => current();
/** 整个面板都用来显示首次启动。 */
export const welcoming = () => !["tips", "over"].includes(current());

/** 要不要从头走。等工具列表读好以后再问。 */
export async function loadWelcome(): Promise<boolean> {
  if ((await Storage.getItem(KEY)) || tools().length) return false;
  current.set("shortcut");
  return true;
}

export function goTo(step: Step): void {
  current.set(step);
  if (!welcoming()) void Storage.setItem(KEY, "yes");
}
export const nextStep = () => goTo(ORDER[ORDER.indexOf(current()) + 1] ?? "over");
