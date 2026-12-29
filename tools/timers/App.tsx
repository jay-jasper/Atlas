import { type Action, activity, List, menuBar, notify, openCommand, say, searchText, setSearchText, setting, toast, tool, widget } from "atlas-sdk";
import { cleanup, effect, signal } from "nsh";
import { saved } from "../shared/saved";
import { clock } from "../shared/units";
import { Glance, type Shown } from "./Glance";
import { dragged, readTimes } from "./time";

interface Timer { id: string; name: string; length: number; /** 停着是 `null`。 */ end: number | null; /** 停着时还剩多少。 */ left: number; /** 到了，通知过了，等用户理它。 */ rang?: boolean }
interface Watch { /** 没在走是 `null`。 */ since: number | null; sum: number; /** 每圈记下时的总时间。 */ laps: number[] }
const NEW: Watch = { since: null, sum: 0, laps: [] };
/** 按真实时间走：Atlas 关着、电脑睡着，锅里的面也在煮。 */
const timers = saved<Timer[]>("timers", []);
const watch = saved<Watch>("watch", NEW);
/** 最近用过的，再来一次只要按回车。 */
const recent = saved<{ name: string; length: number }[]>("recent", []);
const now = signal(Date.now());

/** 到了一直没人理，过多久自己拿掉。 */
const IGNORED = 60 * 60_000;

const left = (t: Timer) => (t.end === null ? t.left : Math.max(0, t.end - now()));
const passed = () => watch().sum + (watch().since === null ? 0 : now() - watch().since!);
const text = (ms: number) => clock(Math.ceil(ms / 1000));
const long = (ms: number) => {
  const [h, m, s] = [Math.floor(ms / 3_600_000), Math.floor(ms / 60_000) % 60, Math.round(ms / 1000) % 60];
  return [h && say(`${h} 小时`, `${h} h`), m && say(`${m} 分钟`, `${m} min`), s && say(`${s} 秒`, `${s} s`)].filter(Boolean).join(" ");
};
const clockAt = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const late = (t: Timer) => { const ago = Math.floor((now() - t.end!) / 60_000); return ago < 1 ? say("到了", "Time’s up") : say(`到了 ${ago} 分钟`, `Up ${ago} min ago`); };
const nameOf = (t: { name: string; length: number }) => t.name || long(t.length);

async function put(list: Timer[]): Promise<void> {
  const gone = timers().filter((old) => !list.some((t) => t.id === old.id));
  await timers.set(list);
  now.set(Date.now());
  for (const t of gone) activity.end(t.id);
  for (const t of list) if (t.rang) activity.end(t.id); else activity.set({ id: t.id, title: nameOf(t), command: "list", ...(t.end === null ? { note: say(`停着，还剩 ${text(t.left)}`, `Paused, ${text(t.left)} left`) } : { until: t.end }) });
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
const more = (id: string) => change(id, (t) => (t.rang ? { ...t, rang: false, end: Date.now() + 60_000 } : t.end === null ? { ...t, left: t.left + 60_000 } : { ...t, end: t.end + 60_000 }));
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
/** 卡片只写到分钟。 */
function show(): void {
  minute = timers().map((t) => Math.ceil(left(t) / 60_000)).join();
  widget.set({
    rows: timers().slice(0, 5).map((t) => ({ id: t.id, title: nameOf(t), note: t.rang ? late(t) : t.end === null ? say("停着", "Paused") : say(`${Math.ceil(left(t) / 60_000)} 分钟`, `${Math.ceil(left(t) / 60_000)} min`) })),
    note: watch().since === null ? "" : say("秒表走着", "Stopwatch running"), empty: say("没有在计时", "No timers"),
  });
}
async function tick(): Promise<void> {
  now.set(Date.now());
  const over = timers().filter((t) => !t.rang && t.end !== null && t.end <= Date.now());
  const ignored = timers().filter((t) => t.rang && t.end! < Date.now() - IGNORED);
  if (ignored.length) await put(timers().filter((t) => !ignored.includes(t)));
  if (!over.length) {
    if (timers().map((t) => Math.ceil(left(t) / 60_000)).join() !== minute) show();
    return;
  }
  // 到了的留着，用户理了才走
  await put(timers().map((t) => (over.includes(t) ? { ...t, rang: true } : t)));
  for (const t of over) {
    const ago = Math.round((Date.now() - t.end!) / 60_000);
    await notify({ id: t.id, title: t.name || say("时间到", "Time’s up"), body: ago > 1 ? say(`${long(t.length)}，${ago} 分钟前就到了`, `${long(t.length)}, up ${ago} minutes ago`) : say(`${long(t.length)}到了`, `${long(t.length)} is up`), command: "list" });
  }
}

type Row = { id: string; title: string; note: string; actions: Action[] };
function Timers() {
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
const spoken = (one: { ms: number; until?: number }) => (one.until ? say(`到 ${clockAt(one.until)}`, `Until ${clockAt(one.until)}`) : long(one.ms));
/** 点卡片里的一行：到了的拿掉，别的停一下或接着走。 */
const poke = (id: string) => (timers().find((t) => t.id === id)?.rang ? remove(id) : toggle(id));
widget.onPick(poke);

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
menuBar.panel(() => (
  <Glance
    now={now()}
    rows={timers().map((t): Shown => ({ id: t.id, name: nameOf(t), time: t.rang ? late(t) : text(left(t)), part: t.length ? left(t) / t.length : 0, paused: t.end === null, rang: t.rang === true }))}
    recent={recent().slice(0, 4).map((r) => ({ ...r, title: nameOf(r) }))}
    watch={{ on: watch().since !== null, time: precise(passed()), used: passed() > 0 }}
    naming={naming()}
    long={long}
    spoken={spoken}
    begin={(name, ms) => { naming.set(null); return begin(name, ms); }}
    toggle={toggle}
    more={more}
    remove={remove}
    press={press}
    reset={() => setWatch(NEW)}
  />
), { width: 300 });
/** 图标旁写什么：正在拖的、到了没理的、最快到的、秒表，一次只写一样。 */
function paintBar(): void {
  const pull = pulling();
  const [first] = timers().filter((t) => t.rang);
  const going = timers().filter((t) => t.end !== null && !t.rang).sort((a, b) => a.end! - b.end!);
  const next = going[0] ?? timers()[0];
  const seconds = setting<boolean>("seconds") !== false;
  const brief = (ms: number) => (ms >= 3_600_000 || !seconds ? long(Math.ceil(ms / 60_000) * 60_000) : text(ms));
  const rest = timers().length > 1 ? ` +${timers().length - 1}` : "";
  const show = (symbol: string, label: string, tip: string, alert = false) =>
    menuBar.set({ drag: true, alert, tip, parts: [{ symbol }, ...(label ? [{ text: label, ...(/^[\d:]+$/.test(label) ? { wide: label.replace(/\d/g, "0") } : {}) }] : [])] });
  if (pull !== null) return show("timer", pull ? say(`${long(pull * 60_000)}，${clockAt(now() + pull * 60_000)} 到`, `${long(pull * 60_000)}, until ${clockAt(now() + pull * 60_000)}`) : say("再往下", "Keep going"), say("松手就定好", "Let go to set"));
  if (first) return show("timer", say(`${nameOf(first).slice(0, 10)} 到了`, `${nameOf(first).slice(0, 14)} is up`), say(`${nameOf(first)}到了，点开看`, `${nameOf(first)} is up`), true);
  if (next) return show(next.end === null ? "pause" : "timer", `${brief(left(next))}${rest}`, say(`${nameOf(next)}，还剩 ${long(left(next))}`, `${nameOf(next)}, ${long(left(next))} left`));
  if (watch().since !== null) return show("stopwatch", seconds ? clock(Math.floor(passed() / 1000)) : long(Math.floor(passed() / 60_000) * 60_000), say("秒表走着", "Stopwatch running"));
  show("timer", "", say("计时器。按住往下拖，定一个时间", "Timers. Hold and drag down to set one"));
}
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
  watch: { run: press },
}, () => {
  void Promise.all([timers.ready, watch.ready, recent.ready]).then(async () => {
    if (timers().length) await put(timers());
    if (watch().since !== null) await setWatch(watch());
    show();
    effect(() => { if (menuBar.on()) paintBar(); });
    // 小窗收起来，就不再等着起名字
    effect(() => { if (!menuBar.open()) naming.set(null); });
    setInterval(() => void tick(), 1000);
  });
});
