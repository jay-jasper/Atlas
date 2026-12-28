import { closePanel, program, type Running, say, setting, toast, tool, widget } from "atlas-sdk";
import { effect } from "nsh";
import { saved } from "../shared/saved";

const on = saved("on", true);
let helper: Promise<Running> | undefined;
const connect = () =>
  (helper ??= program.start<{ left: number; resting: boolean }>("breaks", ["stay"], {
    message: (m) => widget.set({ rows: m.resting ? [{ id: "now", title: say("正在休息", "On a break") }] : m.left >= 0 ? [{ id: "now", title: say("下次休息", "Next break"), note: m.left ? say(`${m.left} 分钟后`, `in ${m.left} min`) : say("马上", "soon") }] : [], empty: say("提醒关着", "Reminders are off") }),
    end: () => { helper = undefined; },
    keep: true,
  }));
const send = async (message: object) => (await connect()).send(message);
const now = async () => { closePanel(); await send({ now: true }); };
widget.onPick(now);
tool({
  now: { run: now },
  toggle: { async run() { await on.ready; await on.set(!on()); await send({ on: on() }); toast(on() ? say("开始提醒休息", "Break reminders on") : say("不再提醒休息", "Break reminders off")); } },
}, () => {
  void on.ready.then(() => send({ on: on() }));
  effect(() => void send({ every: Number(setting("every") ?? 25), length: Number(setting("length") ?? 20) }));
});
