// 读 Rectangle 导出的设置：快捷键、间距、不管的应用。
const ACTIONS: Record<string, string> = {
  leftHalf: "left", rightHalf: "right", topHalf: "top", bottomHalf: "bottom", topLeft: "top-left", topRight: "top-right",
  bottomLeft: "bottom-left", bottomRight: "bottom-right", maximize: "fill", center: "center", restore: "restore",
  firstThird: "third-left", centerThird: "third-center", lastThird: "third-right",
  firstTwoThirds: "two-thirds-left", centerTwoThirds: "two-thirds-center", lastTwoThirds: "two-thirds-right",
  firstFourth: "fourth-1", secondFourth: "fourth-2", thirdFourth: "fourth-3", lastFourth: "fourth-4",
  topLeftSixth: "sixth-1", topCenterSixth: "sixth-2", topRightSixth: "sixth-3", bottomLeftSixth: "sixth-4", bottomCenterSixth: "sixth-5",
  bottomRightSixth: "sixth-6", maximizeHeight: "height", almostMaximize: "comfortable", moveLeft: "move-left", moveRight: "move-right",
  moveUp: "move-up", moveDown: "move-down", nextDisplay: "next-screen", previousDisplay: "previous-screen", tileAll: "tile", tileColumns: "columns",
};

/** 键盘上的位置编号，和 macOS 的一样。 */
const KEYS: Record<number, string> = {
  0: "a", 1: "s", 2: "d", 3: "f", 4: "h", 5: "g", 6: "z", 7: "x", 8: "c", 9: "v", 11: "b", 12: "q", 13: "w", 14: "e", 15: "r", 16: "y", 17: "t",
  18: "1", 19: "2", 20: "3", 21: "4", 22: "6", 23: "5", 24: "=", 25: "9", 26: "7", 27: "-", 28: "8", 29: "0", 30: "]", 31: "o", 32: "u", 33: "[",
  34: "i", 35: "p", 36: "enter", 37: "l", 38: "j", 39: "'", 40: "k", 41: ";", 42: "\\", 43: ",", 44: "/", 45: "n", 46: "m", 47: ".", 48: "tab",
  49: "space", 50: "`", 51: "backspace", 53: "escape", 115: "home", 116: "pageup", 117: "delete", 119: "end", 121: "pagedown",
  122: "f1", 120: "f2", 99: "f3", 118: "f4", 96: "f5", 97: "f6", 98: "f7", 100: "f8", 101: "f9", 109: "f10", 103: "f11", 111: "f12",
  123: "left", 124: "right", 125: "down", 126: "up",
};
const MODIFIERS: [number, string][] = [[1 << 18, "ctrl"], [1 << 19, "alt"], [1 << 17, "shift"], [1 << 20, "mod"]];

export interface Imported {
  /** 命令和快捷键。 */
  keys: Record<string, string>;
  gap?: number;
  /** Atlas 没有的动作，用 Rectangle 里的名字。 */
  skipped: string[];
}

/** 不是 Rectangle 的设置就是 `null`。 */
export function fromRectangle(text: string): Imported | null {
  let file: { shortcuts?: Record<string, { keyCode?: number; modifierFlags?: number }>; defaults?: Record<string, { float?: number }> };
  try {
    file = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof file?.shortcuts !== "object" || !file.shortcuts) return null;
  const keys: Record<string, string> = {};
  const skipped: string[] = [];
  for (const [action, { keyCode = -1, modifierFlags = 0 }] of Object.entries(file.shortcuts)) {
    const [command, key] = [ACTIONS[action], KEYS[keyCode]];
    // 没有修饰键的不能当全局快捷键
    const held = MODIFIERS.filter(([flag]) => modifierFlags & flag).map(([, name]) => name);
    if (command && key && held.length) keys[command] = [...held, key].join("+");
    else skipped.push(action);
  }
  const gap = file.defaults?.gapSize?.float;
  return { keys, skipped, gap: typeof gap === "number" ? gap : undefined };
}
