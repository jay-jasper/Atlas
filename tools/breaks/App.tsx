import { activity, closePanel, menuBar, type Overlay, overlay, say, setting, sounds, system, toast, tool, widget } from "atlas-sdk";
import { effect, platform, signal, untracked } from "nsh";
import { saved } from "../shared/saved";
import { barNow, menuOf } from "./bar";
import { fresh, left, type Rules, tick, WARN } from "./clock";
import { anyTip, Rest, Soon } from "./Rest";

const on = saved("on", true);
// 计时里的专注正走着，它自己会安排休息，这里先不弹
let focusing = false;
const rules = (): Rules => ({ on: on(), every: Math.max(1, Number(setting("every")) || 25) * 60, length: Math.max(1, Number(setting("length")) || 20), focusing });
const seconds = () => Date.now() / 1000;
const clock = fresh(seconds());
const count = signal(0);
let soon: Overlay | undefined;
let rest: Overlay | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

let painted = "";
/** 十秒就会叫一次，没变的不用再说。 */
function paint(): void {
  if (!menuBar.on()) return void (painted = "");
  const next = barNow(clock, rules());
  const text = JSON.stringify(next);
  if (text !== painted) menuBar.set(next);
  painted = text;
}
function report(): void {
  paint();
  const next = left(clock, rules());
  widget.set({
    rows: clock.resting !== undefined ? [{ id: "now", title: say("正在休息", "On a break") }] : next >= 0 ? [{ id: "now", title: say("下次休息", "Next break"), note: next ? say(`${next} 分钟后`, `in ${next} min`) : say("即将开始", "soon") }] : [],
    empty: say("提醒已关闭", "Reminders are off"),
  });
}
/** 预告的按钮：`worked` 是当作已经用了多久。 */
function put(worked: number): void {
  clock.worked = worked;
  clock.warned = undefined;
  clock.held = false;
  show();
}
function start(): void {
  clock.warned = undefined;
  clock.resting = clock.last = seconds();
  const tip = anyTip();
  count.set(rules().length);
  rest = overlay.open(() => <Rest tip={tip} left={count()} end={finish} />, { at: "cover", screens: "all", title: say("休息时间", "Break time") });
  rest.onClose(finish);
  show();
  plan();
}
function finish(): void {
  if (clock.resting === undefined) return;
  clock.resting = undefined;
  clock.worked = 0;
  clock.last = seconds();
  rest?.close();
  rest = undefined;
  show();
  plan();
}
/** 照现在的样子摆好：提示、倒数、小组件。 */
function show(): void {
  if (clock.warned !== undefined) {
    count.set(Math.max(1, Math.round(WARN - (seconds() - clock.warned))));
    soon ??= overlay.open(() => <Soon seconds={count()} later={() => put(rules().every - 300)} skip={() => put(0)} now={start} />, { at: "top", size: { width: 520, height: 60 }, title: say("即将休息", "Break coming up") });
  } else {
    soon?.close();
    soon = undefined;
    if (clock.resting !== undefined) count.set(Math.max(0, Math.ceil(rules().length - (seconds() - clock.resting))));
  }
  report();
}
/** 平时十秒看一次，倒数时一秒一次；关着就不看。 */
function plan(): void {
  clearTimeout(timer);
  timer = undefined;
  const now = rules();
  if (clock.resting === undefined && !now.on) return;
  const near = clock.resting !== undefined || clock.warned !== undefined || now.every - clock.worked < 12;
  timer = setTimeout(() => void look(), near ? 1000 : 10_000);
}
async function look(): Promise<void> {
  try {
    const next = await tick(clock, rules(), seconds(), await system.idle(), async () => (await system.busy()) !== null);
    if (next === "rest") return start();
    if (next === "over") {
      void sounds.play(platform.os !== "windows" ? "Glass" : "Windows Notify").catch(() => {});
      return finish();
    }
    show();
  } catch (error) {
    console.warn(String(error));
  }
  plan();
}
const now = () => { closePanel(); if (clock.resting === undefined) start(); };
widget.onPick(now);
// 从现在剩下的时间往后推；已经到点的从到点算起
menuBar.onItem((id) => { if (on() && clock.resting === undefined) put(Math.min(clock.worked, rules().every) - Number(id.slice("later ".length)) * 60); });
tool({
  now: { run: now },
  toggle: {
    async run() {
      await on.ready;
      await on.set(!on());
      if (clock.resting === undefined) put(0);
      clock.last = seconds();
      plan();
      toast(on() ? say("已打开休息提醒", "Break reminders are on") : say("已关闭休息提醒", "Break reminders are off"));
    },
  },
}, () => {
  void on.ready.then(() => {
    effect(() => { rules(); untracked(() => { report(); plan(); }); });
    effect(() => { menuBar.on(); untracked(paint); });
    effect(() => { if (menuBar.on()) menuBar.menu(menuOf(on())); });
  });
  activity.watch((all) => { focusing = all.some((one) => one.tool === "atlas.timers" && one.id === "clock" && one.until !== undefined); });
});
