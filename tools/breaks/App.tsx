import { activity, closePanel, program, type Running, say, setting, toast, tool, widget } from "atlas-sdk";
import { effect, untracked } from "nsh";
import { saved } from "../shared/saved";

const on = saved("on", true);
let helper: Promise<Running> | undefined;
// 计时里的专注正走着，它自己会安排休息，这里先不弹
let focus = false;
const rest = () => ({ every: Number(setting("every") ?? 25), length: Number(setting("length") ?? 20) });
const connect = () =>
  (helper ??= program.start<{ left: number; resting: boolean }>("breaks", ["stay"], {
    message: (m) => widget.set({ rows: m.resting ? [{ id: "now", title: say("正在休息", "On a break") }] : m.left >= 0 ? [{ id: "now", title: say("下次休息", "Next break"), note: m.left ? say(`${m.left} 分钟后`, `in ${m.left} min`) : say("马上", "soon") }] : [], empty: say("提醒关着", "Reminders are off") }),
    end: () => { helper = undefined; },
    keep: true,
    first: () => ({ on: on(), focus, ...rest() }),
  }));
/** 关着又没开过程序，就不为了说一句设置把它开起来。 */
const send = async (message: object) => { if (helper || on()) await (await connect()).send(message); };
const off = () => widget.set({ rows: [], empty: say("提醒关着", "Reminders are off") });
const now = async () => { closePanel(); await (await connect()).send({ now: true }); };
widget.onPick(now);
tool({
  now: { run: now },
  toggle: { async run() { await on.ready; await on.set(!on()); await send({ on: on() }); toast(on() ? say("开始提醒休息", "Break reminders on") : say("不再提醒休息", "Break reminders off")); } },
}, () => {
  // 读到开关以后再说话，免得关着的也被开起来
  void on.ready.then(() => {
    if (!on()) off();
    effect(() => { const next = rest(); void untracked(() => send(next)); });
  });
  activity.watch((all) => { focus = all.some((one) => one.tool === "atlas.timers" && one.id === "clock" && one.until !== undefined); void on.ready.then(() => send({ focus })); });
});
