import { type Action, List, menuBar, openCommand, openWindow, perform, say, searchText, setSearchText, tool, widget } from "atlas-sdk";
import { cleanup, effect, signal } from "nsh";
import { barNow } from "./bar";
import { Timing } from "./Desk";
import { aim, clock, focusReady, left as focusLeft, lengths, moreFocus, rounds, skipFocus, stopFocus, tickFocus, toggleFocus, wake } from "./focus";
import { Glance } from "./Glance";
import { Prefs } from "./Prefs";
import { begin, lap, late, left, long, more, nameOf, now, passed, precise, press, put, ready, recent, remove, resetWatch, setWatch, spoken, text, tick, timers, toggle, watch } from "./store";
import { dragged, readTimes } from "./time";

const minutes = (ms: number) => { const n = Math.ceil(ms / 60_000); return say(`${n} 分钟`, `${n} min`); };
let painted = "";
/** 卡片只写到分钟，字没变就不发。 */
function show(): void {
  const c = clock();
  const card = {
    rows: [
      ...(c ? [{ id: "focus", title: aim(c), note: c.end === null ? say("停着", "Paused") : minutes(focusLeft()) }] : []),
      ...timers().map((t) => ({ id: t.id, title: nameOf(t), note: t.rang ? late(t) : t.end === null ? say("停着", "Paused") : minutes(left(t)) })),
    ].slice(0, 5),
    note: watch().since !== null ? say("秒表走着", "Stopwatch running") : rounds() ? say(`今天专注 ${rounds()} 个`, `${rounds()} focused today`) : "", empty: say("没有在计时", "Nothing running"),
  };
  const next = JSON.stringify(card);
  if (next === painted) return;
  painted = next;
  widget.set(card);
}

type Row = { id: string; title: string; note: string; actions: Action[] };
function Timers() {
  const focusRow = (): Row => {
    const c = clock();
    return {
      id: "focus", title: c ? `${text(focusLeft())}  ${aim(c)}` : say(`专注 ${minutes(lengths().work)}`, `Focus for ${minutes(lengths().work)}`), note: c?.end === null ? say("停着", "Paused") : rounds() ? say(`今天 ${rounds()} 个`, `${rounds()} today`) : "",
      actions: [
        { title: !c ? say("开始专注", "Start focusing") : c.end === null ? say("接着走", "Resume") : say("暂停", "Pause"), run: () => toggleFocus() },
        ...(c ? [{ title: say("延长 5 分钟", "Add 5 minutes"), shortcut: "mod+e", run: moreFocus }, { title: say("跳到下一段", "Skip to the next one"), shortcut: "mod+right", run: skipFocus }, { title: say("不做了", "Stop"), shortcut: "mod+backspace", run: stopFocus }] : []),
      ],
    };
  };
  const rows = (): Row[] => {
    const typed = searchText().trim();
    const said = readTimes(typed, now());
    if (typed && said.length) return said.map((one, i) => ({ id: `new ${i}`, title: [one.name, spoken(one)].filter(Boolean).join("  "), note: say("回车开始", "Return to start"), actions: [{ title: say("开始", "Start"), run: () => { setSearchText(""); return begin(one.name, one.ms); } }] }));
    const fits = (name: string) => name.toLowerCase().includes(typed.toLowerCase());
    const w = watch();
    const running = w.since !== null;
    const last = w.laps.at(-1);
    return [
      ...timers().filter((t) => fits(nameOf(t))).map((t): Row => ({
        id: t.id, title: `${t.rang ? late(t) : text(left(t))}  ${nameOf(t)}`, note: t.end === null ? say("停着", "Paused") : say(`共 ${long(t.length)}`, `of ${long(t.length)}`),
        actions: [
          t.rang ? { title: say("知道了", "Got it"), run: () => remove(t.id) } : { title: t.end === null ? say("接着走", "Resume") : say("暂停", "Pause"), run: () => toggle(t.id) },
          { title: say("加 1 分钟", "Add 1 minute"), shortcut: "mod+e", run: () => more(t.id) },
          { title: say("删掉", "Remove"), shortcut: "mod+backspace", run: () => remove(t.id) },
        ],
      })),
      ...(fits(`${focusRow().title}${say("专注番茄钟", "Focus Pomodoro")}`) ? [focusRow()] : []),
      ...(fits(say("秒表", "Stopwatch")) ? [{
        id: "watch", title: running || w.sum ? `${precise(passed())}  ${say("秒表", "Stopwatch")}` : say("秒表", "Stopwatch"),
        note: last === undefined ? "" : say(`第 ${w.laps.length} 圈 ${precise(last - (w.laps.at(-2) ?? 0))}`, `Lap ${w.laps.length} ${precise(last - (w.laps.at(-2) ?? 0))}`),
        actions: [
          { title: running ? say("停下", "Stop") : say("开始", "Start"), run: press },
          ...(running ? [{ title: say("记一圈", "Lap"), shortcut: "mod+l", run: lap }] : []),
          ...(w.sum || running ? [{ title: say("归零", "Reset"), shortcut: "mod+backspace", run: resetWatch }] : []),
        ],
      }] : []),
      ...recent().filter((r) => fits(nameOf(r))).map((r): Row => ({ id: `again ${r.name} ${r.length}`, title: nameOf(r), note: say(`再来 ${long(r.length)}`, `Again, ${long(r.length)}`), actions: [{ title: say("再来一次", "Start again"), run: () => begin(r.name, r.length) }] })),
    ];
  };
  // 秒表走着时数得快一点
  effect(() => {
    if (watch().since === null) return;
    const fast = setInterval(() => now.set(Date.now()), 100);
    cleanup(() => clearInterval(fast));
  });
  return (
    <List
      items={rows()}
      id={(row) => row.id}
      title={(row) => row.title}
      detail={(row) => row.note}
      actions={(row) => row.actions}
      always={[{ title: say("打开大窗口", "Open the window"), run: () => openCommand("desk") }]}
      selectFirst={searchText() !== ""}
      placeholder={say("多久，叫什么，例如 25 分钟 泡面", "How long and a name, such as 25 min tea")}
      empty={say("没认出时间。写成“25 分钟”或“1 小时 30 分”", "No time recognized. Try “25 min” or “1 h 30 min”")}
    />
  );
}
/** 点卡片里的一行：到了的拿掉，别的停一下或接着走。 */
widget.onPick((id) => (id === "focus" ? toggleFocus() : timers().find((t) => t.id === id)?.rang ? remove(id) : toggle(id)));

/** 正往下拖着，会定多久；松手以后等着起名字的是多久。 */
const pulling = signal<number | null>(null);
const naming = signal<number | null>(null);
menuBar.onDrag((down, done) => {
  const minutes = dragged(down);
  pulling.set(done ? null : minutes);
  if (!done || !minutes) return;
  naming.set(minutes * 60_000);
  menuBar.show();
});
menuBar.panel(() => <Glance naming={naming()} named={() => naming.set(null)} />, { width: 300 });

tool({
  new: {
    run(input) {
      const typed = (input.args?.time ?? input.text ?? "").trim();
      if (!typed) return openCommand("list");
      const [said] = readTimes(typed, Date.now());
      if (!said) throw new Error(say(`没认出“${typed.slice(0, 40)}”是多久`, `Couldn’t tell how long “${typed.slice(0, 40)}” is`));
      return begin(said.name, said.ms);
    },
  },
  list: { view: () => <Timers /> },
  desk: { window: { title: () => say("计时", "Timers"), width: 900, height: 700, minWidth: 720, minHeight: 480, view: () => <Timing /> } },
  settings: { window: { title: () => say("计时的设置", "Timers settings"), width: 620, height: 720, minWidth: 520, minHeight: 440, view: () => <Prefs /> } },
  watch: { run: press },
  focus: { run: (input) => toggleFocus(input.args?.goal) },
  "focus-more": { run: moreFocus },
  "focus-stop": { run: stopFocus },
}, () => {
  void perform(async () => {
    await Promise.all([ready, focusReady]);
    if (timers().length) await put(timers());
    if (watch().since !== null) await setWatch(watch());
    await wake();
    effect(show);
    effect(() => { if (menuBar.on()) menuBar.set(barNow(pulling())); });
    // 小窗收起来，就不再等着起名字
    effect(() => { if (!menuBar.open()) naming.set(null); });
    setInterval(() => void perform(async () => { now.set(Date.now()); await tick(); await tickFocus(); }), 1000);
  });
}, undefined, () => openWindow("settings"));
