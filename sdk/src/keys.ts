// 快捷键的写法：`⌘⇧K` 或 `cmd+shift+k`，和系统的键码互相换。
import { words } from "./words";

const KEYS: Record<string, number> = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29,
  "]": 30, o: 31, u: 32, "[": 33, i: 34, p: 35, l: 37, j: 38, "'": 39, k: 40, ";": 41, "\\": 42, ",": 43, "/": 44, n: 45, m: 46, ".": 47, "`": 50,
  enter: 36, tab: 48, space: 49, delete: 51, esc: 53, forwarddelete: 117, home: 115, end: 119, pageup: 116, pagedown: 121, left: 123, right: 124, down: 125, up: 126,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111, f13: 105, f14: 107, f15: 113, f16: 106, f17: 64, f18: 79, f19: 80, f20: 90,
};
const SIGNS: Record<string, string> = { "↩": "enter", "⇥": "tab", "␣": "space", "⌫": "delete", "⎋": "esc", "⌦": "forwarddelete", "←": "left", "→": "right", "↓": "down", "↑": "up", return: "enter", escape: "esc", backspace: "delete", 空格: "space", 回车: "enter" };
const MODS: [names: string[], sign: string, flag: number][] = [
  [["⌃", "ctrl", "control"], "⌃", 1 << 18], [["⌥", "alt", "opt", "option"], "⌥", 1 << 19], [["⇧", "shift"], "⇧", 1 << 17], [["⌘", "cmd", "command", "mod"], "⌘", 1 << 20],
];
/** 按键盘上的位置认的一个键：用户录下来的多半是这种。 */
export interface Combo {
  /** 系统的键码。 */
  key: number;
  /** `CGEventFlags` 里的四个修饰键。 */
  flags: number;
}
/** 用户打的快捷键认成 `Combo`，认不出来是 `null`。 */
export function parseKeys(text: string): Combo | null {
  let rest = text.trim().toLowerCase();
  let flags = 0;
  for (let found = true; found; ) {
    found = false;
    for (const [names, , flag] of MODS) {
      for (const name of names) {
        if (!rest.startsWith(name)) continue;
        const after = rest.slice(name.length);
        if (name.length > 1 && !/^[\s+]/.test(after)) continue;
        rest = after.replace(/^\s*\+?\s*/, "");
        flags |= flag;
        found = true;
      }
    }
  }
  const key = KEYS[SIGNS[rest] ?? rest];
  return key === undefined ? null : { key, flags };
}
/** 写成给人看的 `⇧⌘K`；Windows 上是 `Ctrl+Shift+K` 这样的。 */
export function showKeys({ key, flags }: Combo): string {
  const name = Object.keys(KEYS).find((k) => KEYS[k] === key) ?? "?";
  const sign = Object.keys(SIGNS).find((s) => s.length === 1 && SIGNS[s] === name);
  return words(MODS.filter(([, , flag]) => flags & flag).map(([, s]) => s).join("") + (sign ?? (name.length > 1 && !name.startsWith("f") ? name : name.toUpperCase())));
}
/** 交给 Atlas 的样子。字写成的带上那个字，按打出来的认：法语键盘的 Q 不在同一个地方。 */
export function wireKeys(keys: string | Combo): Combo & { letter?: string } {
  if (typeof keys !== "string") return { key: keys.key, flags: keys.flags };
  const combo = parseKeys(keys);
  if (!combo) throw new Error(`keys: ${keys}`);
  const name = Object.keys(KEYS).find((k) => KEYS[k] === combo.key)!;
  return name.length === 1 ? { ...combo, letter: name } : combo;
}
