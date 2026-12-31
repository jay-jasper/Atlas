// 工具自己的悬浮窗。开着时引擎不能停；盖满屏幕又挡住鼠标的，由 Atlas 保底：按一下 Esc 告诉工具，连按三下直接停掉它。
import { signal } from "nsh";
import { GlobalShortcut } from "nsh/desktop";

export interface Floats {
  /** 开着几个。 */
  open: number;
  /** 其中挡住鼠标的盖满屏幕的。 */
  covers: number;
}
const all = signal<Record<string, Floats>>({});
export const floats = (tool: string) => all()[tool]?.open ?? 0;
export const covering = () => Object.entries(all()).filter(([, one]) => one.covers > 0).map(([tool]) => tool);

const FAST_MS = 1200;
let pressed: number[] = [];
/** 连着按了三下没有。 */
export function thrice(at: number): boolean {
  pressed = [...pressed.filter((one) => at - one < FAST_MS), at];
  if (pressed.length < 3) return false;
  pressed = [];
  return true;
}

let listening = false;
export function setFloats(tool: string, now: Floats, on: { escape: (tool: string) => void; stop: (tool: string) => void }): void {
  all.update(({ [tool]: _, ...rest }) => (now.open > 0 ? { ...rest, [tool]: now } : rest));
  const wanted = covering().length > 0;
  if (wanted === listening) return;
  listening = wanted;
  pressed = [];
  if (!wanted) return GlobalShortcut.unregister("escape");
  void GlobalShortcut.register("escape", () => {
    const tools = covering();
    tools.forEach(thrice(Date.now()) ? on.stop : on.escape);
  });
}
