// 打了码的条目，用户点了“显示”就先不盖。
import { isSecret, mask } from "atlas-sdk";
import { signal } from "nsh";

export { isSecret, mask };
/** 用户点了“显示”的，关掉工具以前一直显示。 */
const open = signal<string[]>([]);
export const isOpen = (id: string) => open().includes(id);
export const flip = (id: string) => open.update((all) => (all.includes(id) ? all.filter((one) => one !== id) : [...all, id]));
/** 界面上写的文字，凡是要给人看的都过一遍。 */
export const shown = (id: string, text: string) => (isOpen(id) ? text : mask(text));
