// 菜单栏图标旁写什么，中键点了做什么。一次只写一样，挑现在最要紧的：到了没理的、专注或休息、最快到的计时器、秒表。
import { type BarContent, type BarPart, notify, say, setting } from "atlas-sdk";
import { clock } from "../shared/units";
import { aim, clock as focus, left as focusLeft, toggleFocus } from "./focus";
import { clockAt, left, long, nameOf, now, passed, press, remove, text, type Timer, timers, toggle, watch } from "./store";

const ICON: BarPart = { icon: "assets/bar.svg" };
const rung = () => timers().find((t) => t.rang);
/** 最快到的那个，都停着就是第一个。 */
const nextUp = (): Timer | undefined => timers().filter((t) => t.end !== null).sort((a, b) => a.end! - b.end!)[0] ?? timers()[0];
/** 上次用中键停下的。再点先让它接着走，不去停另一个。 */
let held = "";
/** 停下或继续图标旁写着的那个；到了的就当看过了。什么都没有就不做。 */
export async function middle(): Promise<void> {
  const rang = rung();
  if (rang) {
    notify.close(rang.id);
    return remove(rang.id);
  }
  if (focus()) return toggleFocus();
  const one = timers().find((t) => t.id === held && t.end === null) ?? nextUp();
  if (one) {
    held = one.end === null ? "" : one.id;
    return toggle(one.id);
  }
  if (watch().since !== null) return press();
}
export function barNow(pull: number | null): BarContent {
  const seconds = setting<boolean>("seconds") !== false;
  const brief = (ms: number) => (ms >= 3_600_000 || !seconds ? long(Math.ceil(ms / 60_000) * 60_000) : text(ms));
  const show = (part: BarPart, label: string, tip: string, alert = false): BarContent =>
    ({ drag: true, alert, tip, parts: [part, ...(label ? [{ text: label, ...(/^[\d:]+$/.test(label) ? { wide: label.replace(/\d/g, "0") } : {}) }] : [])] });
  if (pull !== null) return show(ICON, pull ? say(`${long(pull * 60_000)}，${clockAt(now() + pull * 60_000)} 到`, `${long(pull * 60_000)}, until ${clockAt(now() + pull * 60_000)}`) : say("继续往下拖", "Keep dragging"), say("松手即可设置", "Release to set"));
  const rang = rung();
  if (rang) return show(ICON, say(`${nameOf(rang).slice(0, 10)} 时间到`, `${nameOf(rang).slice(0, 14)} is up`), say(`${nameOf(rang)}时间到，点击查看`, `${nameOf(rang)} is up`), true);
  const c = focus();
  if (c) {
    const tip = say(`${aim(c)}，还剩 ${long(focusLeft())}`, `${aim(c)}, ${long(focusLeft())} left`);
    return show(c.end === null ? { symbol: "pause" } : c.phase === "work" ? { meter: c.total ? Math.min(1, focusLeft() / c.total) : 0 } : { symbol: "cup.and.saucer" }, brief(focusLeft()), tip);
  }
  const next = nextUp();
  const rest = timers().length > 1 ? ` +${timers().length - 1}` : "";
  if (next) return show(next.end === null ? { symbol: "pause" } : { ring: Math.min(1, left(next) / next.length) }, `${brief(left(next))}${rest}`, say(`${nameOf(next)}，还剩 ${long(left(next))}`, `${nameOf(next)}, ${long(left(next))} left`));
  if (watch().since !== null) return show({ symbol: "stopwatch" }, seconds ? clock(Math.floor(passed() / 1000)) : long(Math.floor(passed() / 60_000) * 60_000), say("秒表正在运行", "Stopwatch running"));
  return show(ICON, "", say("计时。按住图标往下拖可设置计时器", "Timers. Hold the icon and drag down to set one"));
}
