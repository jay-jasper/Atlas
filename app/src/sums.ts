// 算过的：打了什么、得多少。只存在这台电脑上，和“记住搜过的”一起开关。
import { signal, Storage } from "nsh";
import { pref } from "./prefs";

export interface Sum { asked: string; text: string; value: string }
export const SUMS_PAGE = "atlas/sums";
const KEY = "sums";
const MOST = 100;
const kept = signal<Sum[]>([]);
/** 新的在前。 */
export const sums = () => (pref("history") ? kept() : []);
export const sumsLike = (text: string) => {
  const wanted = text.trim().toLowerCase();
  return sums().filter((one) => `${one.asked} ${one.text} ${one.value}`.toLowerCase().includes(wanted));
};
export async function loadSums(): Promise<void> {
  try {
    const saved = JSON.parse((await Storage.getItem(KEY)) ?? "[]") as Partial<Sum>[];
    kept.set(saved.filter((one): one is Sum => [one?.asked, one?.text, one?.value].every((word) => typeof word === "string")));
  } catch (error) {
    console.warn(String(error)); // 坏了就从头记
  }
}
export function rememberSum(sum: Sum): void {
  if (!pref("history")) return;
  kept.update((all) => [sum, ...all.filter((one) => one.asked !== sum.asked)].slice(0, MOST));
  void Storage.setItem(KEY, JSON.stringify(kept()));
}
export function forgetSums(): void {
  kept.set([]);
  void Storage.removeItem(KEY);
}
/** `+10` 接着上一个答案算，写成完整的算式。减号不算：`-5` 多半就是负五。 */
export function goOn(text: string): string | null {
  const last = sums()[0];
  if (!last || !/^-?\d+(\.\d+)?$/.test(last.value) || !/^[+*/×÷]\s*\d/.test(text.trim())) return null;
  return `${last.value.startsWith("-") ? `(${last.value})` : last.value}${text.trim()}`;
}
