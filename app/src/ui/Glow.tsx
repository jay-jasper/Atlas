// 有事等用户时，屏幕四边亮两下。默认关；亮完窗口就没了，平时不占东西，也不挡点击。
import { effect, reduceMotion, signal, untracked, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { Shell } from "atlas-native";
import { hushed } from "../prefs";
import { working } from "../runner";
import { glows } from "../settings";
import { accent } from "./parts";
import { displayAt } from "./place";

const FADE = 450;
let window: WindowRef | undefined;

const keyOf = (one: { tool: string; id: string }) => `${one.tool}/${one.id}`;
/** 刚开始等的。以前就在等的不再亮。 */
export const newlyWaiting = (before: ReadonlySet<string>, now: { tool: string; id: string; waiting?: boolean }[]) =>
  now.filter((one) => one.waiting).map(keyOf).filter((key) => !before.has(key));

/** 系统设了减少动态效果，就静静亮一会儿，不闪。 */
export function glow(): void {
  const screen = displayAt();
  if (window?.state() || !screen) return;
  const lit = signal(0);
  const still = untracked(reduceMotion);
  window = Window.open(() => (
    <View accessible={false} style={{ flex: 1, opacity: still ? 0.8 : lit(), boxShadow: `inset 0 0 46px 6px ${accent()}`, transitionProperty: "opacity", transitionDuration: FADE, transitionTimingFunction: "ease-in-out" }} />
  ), {
    id: "glow", title: "glow", kind: "popup", level: "aboveDock", workspaces: "all", activate: false, closeOnBlur: false, closeOnEscape: false, transparent: true, shadow: false, resizable: false,
    defaultPosition: screen.bounds.origin, defaultSize: screen.bounds.size,
  });
  // 不挡点击。写成窗口的 `pointerEvents` 要声明能力，一声明别的能力就都得逐项列
  setTimeout(() => Shell.clickThrough("glow"), 0);
  const steps = still ? [] : [1, 0.25, 1, 0];
  steps.forEach((value, i) => setTimeout(() => lit.set(value), 30 + i * FADE));
  setTimeout(() => window?.close(), still ? 1800 : 80 + (steps.length + 1) * FADE);
}

export function startGlow(): void {
  let seen = new Set<string>();
  effect(() => {
    const now = working();
    if (newlyWaiting(seen, now).length && untracked(glows) && !untracked(hushed)) untracked(glow);
    seen = new Set(now.filter((one) => one.waiting).map(keyOf));
  });
}
