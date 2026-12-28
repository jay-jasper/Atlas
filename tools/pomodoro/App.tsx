import { activity, colors, notify, say, setChrome, setting, toast, tool, widget } from "atlas-sdk";
import { effect, signal, Text, View } from "nsh";
import { saved } from "../shared/saved";
import { begin, type Clock, extend, type Lengths, look, next, pause, type Phase, remaining, resume } from "./clock";

/** 重新打开 Atlas 也接着数。 */
const clock = saved<Clock | null>("clock", null);
/** 每天做完几个。 */
const days = saved<Record<string, number>>("days", {});
const now = signal(Date.now());
const minutes = (id: string, first: number) => Math.max(1, Number(setting(id) ?? first)) * 60_000;
const lengths = (): Lengths => ({ work: minutes("work", 25), short: minutes("short", 5), long: minutes("long", 15), every: Math.max(1, Number(setting("every") ?? 4)) });
const nameOf = (phase: Phase) => ({ work: say("专注", "Focus"), short: say("休息", "Break"), long: say("长休息", "Long break") })[phase];
const today = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const text = (ms: number) => { const s = Math.ceil(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };

async function put(c: Clock | null): Promise<void> {
  await clock.set(c);
  now.set(Date.now());
  if (!c) activity.end("clock");
  else activity.set(c.end === null ? { id: "clock", title: nameOf(c.phase), note: say(`停着，还剩 ${text(c.left)}`, `Paused, ${text(c.left)} left`), command: "show" } : { id: "clock", title: nameOf(c.phase), until: c.end, command: "show" });
  show();
}
function show(): void {
  const c = clock();
  const done = days()[today()] ?? 0;
  widget.set({ rows: c ? [{ id: "show", title: nameOf(c.phase), note: c.end === null ? say("停着", "Paused") : say(`${Math.ceil(remaining(c, Date.now()) / 60_000)} 分钟`, `${Math.ceil(remaining(c, Date.now()) / 60_000)} min`) }] : [], note: done ? say(`今天 ${done} 个`, `${done} today`) : "", empty: say("没有在计时", "Not running") });
}
const start = (phase: Phase = "work", round = 0) => { notify.close("over"); return put(begin(phase, lengths(), Date.now(), round)); };
let minute = -1;
async function tick(): Promise<void> {
  const c = clock();
  if (!c || c.end === null) return;
  const { clock: seen, over } = look(c, Date.now());
  now.set(Date.now());
  if (seen.end !== c.end) await put(seen); // 睡醒了
  else c.seen = seen.seen;
  if (!over) {
    const left = Math.ceil(remaining(c, Date.now()) / 60_000);
    if (left !== minute) { minute = left; show(); }
    return;
  }
  const then = next(c, lengths());
  if (c.phase === "work") await days.set({ ...Object.fromEntries(Object.entries(days()).slice(-60)), [today()]: (days()[today()] ?? 0) + 1 });
  const auto = setting<boolean>("auto") !== false;
  // 停在下一段的开头，等用户说开始
  const fresh = begin(then.phase, lengths(), Date.now(), then.round);
  await put(auto ? fresh : pause(fresh, Date.now()));
  await notify({ id: "over", title: c.phase === "work" ? say(`专注到点了，歇 ${Math.round(lengths()[then.phase] / 60_000)} 分钟`, `Focus is over. Take ${Math.round(lengths()[then.phase] / 60_000)} minutes`) : say("休息够了，开始下一个", "Break’s over. Time for the next one"), body: auto ? say(`今天做了 ${days()[today()] ?? 0} 个`, `${days()[today()] ?? 0} done today`) : say("点一下开始", "Click to start"), command: auto ? "show" : "toggle" });
}
async function toggle(): Promise<void> {
  await clock.ready;
  const c = clock();
  if (!c) return start();
  notify.close("over");
  await put(c.end === null ? resume(c, Date.now()) : pause(c, Date.now()));
}
async function more(): Promise<void> {
  const c = clock();
  if (!c) return toast(say("没有在计时", "Not running"), true);
  await put(extend(c, 5 * 60_000));
}
function Show() {
  effect(() => {
    const c = clock();
    setChrome({ search: false, title: say("番茄钟", "Pomodoro"), actions: [
      { title: !c ? say("开始专注", "Start focusing") : c.end === null ? say("接着走", "Resume") : say("暂停", "Pause"), run: toggle },
      ...(c ? [{ title: say("延长 5 分钟", "Add 5 minutes"), shortcut: "mod+e", run: more }, { title: say("跳到下一段", "Skip to the next one"), shortcut: "mod+right", run: () => { const n = next(c, lengths()); return start(n.phase, c.phase === "work" ? c.round : n.round); } }, { title: say("不做了", "Stop"), shortcut: "mod+backspace", run: () => put(null) }] : []),
    ] });
  });
  const c = () => clock();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10 }}>
      <Text style={{ fontSize: 15, color: colors().sub }}>{c() ? `${nameOf(c()!.phase)}${c()!.end === null ? say("，停着", ", paused") : ""}` : say("准备好了就按回车", "Press Return when you’re ready")}</Text>
      <Text accessibilityLabel={c() ? say(`还剩 ${Math.ceil(remaining(c()!, now()) / 60_000)} 分钟`, `${Math.ceil(remaining(c()!, now()) / 60_000)} minutes left`) : ""} style={{ fontSize: 76, fontWeight: 300, fontVariant: ["tabular-nums"], color: colors().text }}>{text(c() ? remaining(c()!, now()) : lengths().work)}</Text>
      <Text style={{ fontSize: 13, color: colors().sub }}>{say(`今天做了 ${days()[today()] ?? 0} 个`, `${days()[today()] ?? 0} done today`)}</Text>
    </View>
  );
}
widget.onPick(toggle);
tool({ toggle: { run: toggle }, show: { view: () => <Show /> }, more: { run: more }, stop: { run: () => put(null) } }, () => {
  void Promise.all([clock.ready, days.ready]).then(() => {
    // 关着 Atlas 的时间当作睡着了
    if (clock()) void put(look(clock()!, Date.now()).clock);
    else show();
  });
  setInterval(() => void tick(), 1000);
});
