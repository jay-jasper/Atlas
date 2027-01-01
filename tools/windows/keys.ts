// 用户给每条命令设的键。和主界面“快捷键”页是同一份，这里只读一遍，几处共用。
import { commands, say, toast } from "atlas-sdk";
import { keymap, signal } from "nsh";
import manifest from "./atlas.json";

type Hotkey = Awaited<ReturnType<typeof commands.hotkeys>>[number];
const all = signal<Hotkey[]>([]);
export const refreshKeys = () => commands.hotkeys().then((next) => all.set(next), (error: unknown) => console.warn(String(error)));
export const keyOf = (id: string) => all().find((one) => one.id === id);
/** 按系统的写法给人看。写坏了的照原样。 */
export function label(keys: string): string {
  try {
    return keys && keymap.label(keys);
  } catch {
    return keys;
  }
}
/** 能用的键；没设、和别的撞了的是空的。 */
export const shownKey = (id: string) => (keyOf(id)?.problem ? "" : label(keyOf(id)?.keys ?? ""));
/** 设了却用不了的，和为什么。 */
export const troubles = () => all().filter((one) => one.keys && one.problem);

export async function record(id: string, keys: string): Promise<void> {
  if (!(await commands.setHotkey(id, keys).catch(() => false))) toast(say("此快捷键无法使用，需要包含 ⌘、⌥ 或 ⌃", "That shortcut won’t work. Include ⌘, ⌥ or ⌃"), true);
  setTimeout(() => void refreshKeys(), 250); // 登记要一点时间
}

/** 清单里写的命令。名字也从这里来，不另写一份。 */
const known = new Map(manifest.commands.map((one) => [one.id, one]));
export const titleOf = (id: string) => {
  const { zh, en } = known.get(id)?.title ?? { zh: "", en: "" };
  return say(zh, en);
};
/** 键位图上从上到下排的，和没设键时用哪个字母。 */
export const MAP = [
  ["top-left", "top", "top-right"], ["left", "fill", "right"], ["bottom-left", "bottom", "bottom-right"],
  ["third-left", "third-center", "third-right"], ["two-thirds-left", "two-thirds-center", "two-thirds-right"], ["center", "restore", "next-screen"],
];
const LETTERS: Record<string, string> = {
  "top-left": "u", top: "up", "top-right": "i", left: "left", fill: "enter", right: "right", "bottom-left": "j", bottom: "down", "bottom-right": "k",
  "third-left": "d", "third-center": "f", "third-right": "g", "two-thirds-left": "e", "two-thirds-center": "r", "two-thirds-right": "t",
  center: "c", restore: "backspace", "next-screen": "n",
};
const last = (keys: string) => /[^+]+$/.exec(keys)?.[0];
/**
 * 键位图里每个位置按哪个键：用户给它设的快捷键的最后一个，没设或者重了就用现成的字母。数字和 `esc` 另有用处。
 * `held` 是正按着 `⌃⌥` 看的，只有那些真的是 `⌃⌥` 加一个键的才写。
 */
export function letters(keys: Pick<Hotkey, "id" | "keys" | "problem">[], held = false): Map<string, string> {
  const found = new Map<string, string>();
  const free = (letter: string) => !/^(\d|escape)$/.test(letter) && ![...found.values()].includes(letter);
  for (const id of MAP.flat()) {
    const one = keys.find((key) => key.id === id);
    if (!one?.keys || (held && (one.problem || !/^(ctrl\+alt|alt\+ctrl)\+[^+]+$/.test(one.keys)))) continue;
    const letter = last(one.keys);
    if (letter && free(letter)) found.set(id, letter);
  }
  if (!held) for (const id of MAP.flat()) if (!found.has(id) && free(LETTERS[id]!)) found.set(id, LETTERS[id]!);
  return found;
}
export const lettersNow = (held: boolean) => letters(all(), held);

/** 用方向键在一行行的格子里走。还没选过时，哪个方向都先到第一格；换行时找最靠近的那一列。 */
export function walk(rows: string[][], at: string | null, way: "left" | "right" | "up" | "down"): string | null {
  const full = rows.filter((row) => row.length);
  const row = full.findIndex((one) => one.includes(at ?? ""));
  if (row < 0) return full[0]?.[0] ?? null;
  const column = full[row]!.indexOf(at!);
  if (way === "left" || way === "right") return full[row]![column + (way === "left" ? -1 : 1)] ?? at;
  const next = full[row + (way === "up" ? -1 : 1)];
  return next ? next[Math.min(column, next.length - 1)]! : at;
}
