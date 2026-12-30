// 菜单栏图标旁写什么。一次只写一样，挑现在最要紧的：到了没理的、专注或休息、最快到的计时器、秒表。
import { type BarContent, type BarPart, say, setting } from "atlas-sdk";
import { clock } from "../shared/units";
import { aim, clock as focus, left as focusLeft } from "./focus";
import { clockAt, left, long, nameOf, now, passed, text, timers, watch } from "./store";

const ICON: BarPart = { icon: "assets/bar.svg" };
export function barNow(pull: number | null): BarContent {
  const seconds = setting<boolean>("seconds") !== false;
  const brief = (ms: number) => (ms >= 3_600_000 || !seconds ? long(Math.ceil(ms / 60_000) * 60_000) : text(ms));
  const show = (part: BarPart, label: string, tip: string, alert = false): BarContent =>
    ({ drag: true, alert, tip, parts: [part, ...(label ? [{ text: label, ...(/^[\d:]+$/.test(label) ? { wide: label.replace(/\d/g, "0") } : {}) }] : [])] });
  if (pull !== null) return show(ICON, pull ? say(`${long(pull * 60_000)}，${clockAt(now() + pull * 60_000)} 到`, `${long(pull * 60_000)}, until ${clockAt(now() + pull * 60_000)}`) : say("再往下", "Keep going"), say("松手就定好", "Let go to set"));
  const rang = timers().find((t) => t.rang);
  if (rang) return show(ICON, say(`${nameOf(rang).slice(0, 10)} 到了`, `${nameOf(rang).slice(0, 14)} is up`), say(`${nameOf(rang)}到了，点开看`, `${nameOf(rang)} is up`), true);
  const c = focus();
  if (c) {
    const tip = say(`${aim(c)}，还剩 ${long(focusLeft())}`, `${aim(c)}, ${long(focusLeft())} left`);
    return show(c.end === null ? { symbol: "pause" } : c.phase === "work" ? { meter: c.total ? Math.min(1, focusLeft() / c.total) : 0 } : { symbol: "cup.and.saucer" }, brief(focusLeft()), tip);
  }
  const next = timers().filter((t) => t.end !== null).sort((a, b) => a.end! - b.end!)[0] ?? timers()[0];
  const rest = timers().length > 1 ? ` +${timers().length - 1}` : "";
  if (next) return show(next.end === null ? { symbol: "pause" } : ICON, `${brief(left(next))}${rest}`, say(`${nameOf(next)}，还剩 ${long(left(next))}`, `${nameOf(next)}, ${long(left(next))} left`));
  if (watch().since !== null) return show({ symbol: "stopwatch" }, seconds ? clock(Math.floor(passed() / 1000)) : long(Math.floor(passed() / 60_000) * 60_000), say("秒表走着", "Stopwatch running"));
  return show(ICON, "", say("计时。按住往下拖，定一个时间", "Timers. Hold and drag down to set one"));
}
