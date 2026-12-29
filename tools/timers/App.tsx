import { type Action, activity, List, notify, openCommand, program, type Running, say, searchText, setSearchText, setting, toast, tool, widget } from "atlas-sdk";
import { cleanup, effect, platform, signal } from "nsh";
import { saved } from "../shared/saved";
import { clock } from "../shared/units";
import { readTime } from "./time";

interface Timer { id: string; name: string; length: number; /** 停着是 `null`。 */ end: number | null; /** 停着时还剩多少。 */ left: number }
interface Watch { /** 没在走是 `null`。 */ since: number | null; sum: number; /** 每圈记下时的总时间。 */ laps: number[] }
const NEW: Watch = { since: null, sum: 0, laps: [] };
/** 按真实时间走：Atlas 关着、电脑睡着，锅里的面也在煮。 */
const timers = saved<Timer[]>("timers", []);
const watch = saved<Watch>("watch", NEW);
/** 最近用过的，再来一次只要按回车。 */
const recent = saved<{ name: string; length: number }[]>("recent", []);
const now = signal(Date.now());

const left = (t: Timer) => (t.end === null ? t.left : Math.max(0, t.end - now()));
const passed = () => watch().sum + (watch().since === null ? 0 : now() - watch().since!);
const text = (ms: number) => clock(Math.ceil(ms / 1000));
const long = (ms: number) => {
  const [h, m, s] = [Math.floor(ms / 3_600_000), Math.floor(ms / 60_000) % 60, Math.round(ms / 1000) % 60];
  return [h && say(`${h} 小时`, `${h} h`), m && say(`${m} 分钟`, `${m} min`), s && say(`${s} 秒`, `${s} s`)].filter(Boolean).join(" ");
};
const nameOf = (t: { name: string; length: number }) => t.name || long(t.length);

async function put(list: Timer[]): Promise<void> {
  const gone = timers().filter((old) => !list.some((t) => t.id === old.id));
  await timers.set(list);
  now.set(Date.now());
  for (const t of gone) activity.end(t.id);
  for (const t of list) activity.set({ id: t.id, title: nameOf(t), command: "list", ...(t.end === null ? { note: say(`停着，还剩 ${text(t.left)}`, `Paused, ${text(t.left)} left`) } : { until: t.end }) });
  show();
}
async function begin(name: string, length: number): Promise<void> {
  await timers.ready;
  await recent.set([{ name, length }, ...recent().filter((r) => r.name !== name || r.length !== length)].slice(0, 6));
  await put([...timers(), { id: `t${Date.now().toString(36)}`, name, length, end: Date.now() + length, left: length }].sort((a, b) => left(a) - left(b)));
  toast(say(`${name ? `“${name}”` : ""}${long(length)}，开始了`, `${name ? `“${name}”, ` : ""}${long(length)}, started`));
}
const change = (id: string, next: (t: Timer) => Timer) => put(timers().map((t) => (t.id === id ? next(t) : t)));
const toggle = (id: string) => change(id, (t) => (t.end === null ? { ...t, end: Date.now() + t.left } : { ...t, end: null, left: left(t) }));
const more = (id: string) => change(id, (t) => (t.end === null ? { ...t, left: t.left + 60_000 } : { ...t, end: t.end + 60_000 }));
const remove = (id: string) => put(timers().filter((t) => t.id !== id));

async function setWatch(next: Watch): Promise<void> {
  await watch.set(next);
  now.set(Date.now());
  if (next.since === null) activity.end("watch");
  else activity.set({ id: "watch", title: say("秒表", "Stopwatch"), since: next.since - next.sum, command: "list" });
  show();
}
async function press(): Promise<void> {
  await watch.ready;
  now.set(Date.now());
  const w = watch();
  await setWatch(w.since === null ? { ...w, since: Date.now() } : { ...w, since: null, sum: passed() });
  toast(w.since === null ? say("秒表走着", "Stopwatch running") : say(`停在 ${precise(watch().sum)}`, `Stopped at ${precise(watch().sum)}`));
}
const precise = (ms: number) => `${clock(ms / 1000)}.${Math.floor(ms / 100) % 10}`;

let minute = "";
/** 卡片只写到分钟，菜单栏自己数秒。 */
function show(): void {
  minute = timers().map((t) => Math.ceil(left(t) / 60_000)).join();
  widget.set({
    rows: timers().slice(0, 5).map((t) => ({ id: t.id, title: nameOf(t), note: t.end === null ? say("停着", "Paused") : say(`${Math.ceil(left(t) / 60_000)} 分钟`, `${Math.ceil(left(t) / 60_000)} min`) })),
    note: watch().since === null ? "" : say("秒表走着", "Stopwatch running"), empty: say("没有在计时", "No timers"),
  });
  void bar?.then((one) => one.send({ timers: timers().map((t) => ({ id: t.id, name: nameOf(t), end: t.end ?? 0, left: t.left })) }));
}
async function tick(): Promise<void> {
  now.set(Date.now());
  const over = timers().filter((t) => t.end !== null && t.end <= Date.now());
  if (!over.length) {
    if (timers().map((t) => Math.ceil(left(t) / 60_000)).join() !== minute) show();
    return;
  }
  await put(timers().filter((t) => !over.includes(t)));
  for (const t of over) {
    const late = Math.round((Date.now() - t.end!) / 60_000);
    await notify({ id: t.id, title: t.name || say("时间到", "Time’s up"), body: late > 1 ? say(`${long(t.length)}，${late} 分钟前就到了`, `${long(t.length)}, up ${late} minutes ago`) : say(`${long(t.length)}到了`, `${long(t.length)} is up`), command: "list" });
  }
}

/** 菜单栏的图标，开了那项设置才有。 */
let bar: Promise<Running> | undefined;
function menuBar(on: boolean): void {
  if (platform.os !== "macos" || on === Boolean(bar)) return;
  if (!on) {
    void bar?.then((one) => one.stop());
    bar = undefined;
    return;
  }
  bar = program.start<{ start?: number; name?: string; toggle?: string; remove?: string }>("timers", ["stay"], {
    message(m) {
      if (m.start) void begin(m.name ?? "", m.start);
      if (m.toggle) void toggle(m.toggle);
      if (m.remove) void remove(m.remove);
    },
    end: () => { bar = undefined; },
    keep: true,
  });
  bar.then(show, () => { bar = undefined; });
}

type Row = { id: string; title: string; note: string; actions: Action[] };
function Timers() {
  const rows = (): Row[] => {
    const typed = searchText().trim();
    const said = typed ? readTime(typed) : null;
    if (said) return [{ id: "new", title: said.name ? `${said.name}  ${long(said.ms)}` : long(said.ms), note: say("回车开始", "Return to start"), actions: [{ title: say("开始", "Start"), run: () => { setSearchText(""); return begin(said.name, said.ms); } }] }];
    const fits = (name: string) => name.toLowerCase().includes(typed.toLowerCase());
    const w = watch();
    const running = w.since !== null;
    const last = w.laps.at(-1);
    return [
      ...timers().filter((t) => fits(nameOf(t))).map((t): Row => ({
        id: t.id, title: `${text(left(t))}  ${nameOf(t)}`, note: t.end === null ? say("停着", "Paused") : say(`共 ${long(t.length)}`, `of ${long(t.length)}`),
        actions: [
          { title: t.end === null ? say("接着走", "Resume") : say("暂停", "Pause"), run: () => toggle(t.id) },
          { title: say("加 1 分钟", "Add 1 minute"), shortcut: "mod+e", run: () => more(t.id) },
          { title: say("删掉", "Remove"), shortcut: "mod+backspace", run: () => remove(t.id) },
        ],
      })),
      ...(fits(say("秒表", "Stopwatch")) ? [{
        id: "watch", title: running || w.sum ? `${precise(passed())}  ${say("秒表", "Stopwatch")}` : say("秒表", "Stopwatch"),
        note: last === undefined ? "" : say(`第 ${w.laps.length} 圈 ${precise(last - (w.laps.at(-2) ?? 0))}`, `Lap ${w.laps.length} ${precise(last - (w.laps.at(-2) ?? 0))}`),
        actions: [
          { title: running ? say("停下", "Stop") : say("开始", "Start"), run: press },
          ...(running ? [{ title: say("记一圈", "Lap"), shortcut: "mod+l", run: () => watch.set({ ...w, laps: [...w.laps, passed()] }) }] : []),
          ...(w.sum || running ? [{ title: say("归零", "Reset"), shortcut: "mod+backspace", run: () => setWatch(NEW) }] : []),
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
      selectFirst={searchText() !== ""}
      placeholder={say("多久，叫什么，例如 25 分钟 泡面", "How long and a name, such as 25 min tea")}
      empty={say("没认出时间。写成“25 分钟”或“1 小时 30 分”", "No time recognized. Try “25 min” or “1 h 30 min”")}
    />
  );
}
widget.onPick((id) => toggle(id));
tool({
  new: {
    run(input) {
      const typed = (input.args?.time ?? input.text ?? "").trim();
      if (!typed) return openCommand("list");
      const said = readTime(typed);
      if (!said) throw new Error(say(`没认出“${typed.slice(0, 40)}”是多久`, `Couldn’t tell how long “${typed.slice(0, 40)}” is`));
      return begin(said.name, said.ms);
    },
  },
  list: { view: () => <Timers /> },
  watch: { run: press },
}, () => {
  void Promise.all([timers.ready, watch.ready, recent.ready]).then(async () => {
    if (timers().length) await put(timers());
    if (watch().since !== null) await setWatch(watch());
    show();
    effect(() => menuBar(setting<boolean>("bar") === true));
    setInterval(() => void tick(), 1000);
  });
});
