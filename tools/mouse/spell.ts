import { type Combo, showKeys } from "../shared/keys";

/** `ShortcutInput` 认的写法。 */
export const spell = ({ key, flags }: Combo) => {
  const text = showKeys({ key, flags: 0 });
  const named: Record<string, string> = { "↩": "enter", Enter: "enter", "⇥": "tab", "␣": "space", "⌫": "backspace", "⎋": "escape", Esc: "escape", "⌦": "delete", "←": "left", "→": "right", "↓": "down", "↑": "up" };
  const held = ([[1 << 18, "ctrl"], [1 << 19, "alt"], [1 << 17, "shift"], [1 << 20, "cmd"]] as const).filter(([flag]) => flags & flag).map(([, name]) => name);
  return [...held, named[text] ?? text.toLowerCase()].join("+");
};
