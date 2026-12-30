import { type Combo, showKeys } from "../shared/keys";

/** `ShortcutInput` 认的写法。 */
export const spell = (combo: Combo) => {
  const text = showKeys(combo);
  const named: Record<string, string> = { "↩": "enter", "⇥": "tab", "␣": "space", "⌫": "backspace", "⎋": "escape", "⌦": "delete", "←": "left", "→": "right", "↓": "down", "↑": "up" };
  const key = text.replace(/^[⌃⌥⇧⌘]+/, "");
  return [...[..."⌃⌥⇧⌘"].flatMap((sign, i) => (text.includes(sign) ? [["ctrl", "alt", "shift", "cmd"][i]!] : [])), named[key] ?? key.toLowerCase()].join("+");
};
