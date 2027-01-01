// 量到的都放在这里，Atlas 在量。谁在看、菜单栏里放了什么，决定量得多勤。
import { db, menuBar, notify, say, setting, type StatKind, type Stats, system, widget, why } from "atlas-sdk";
import { cleanup, computed, effect, signal, untracked } from "nsh";
import { windowState } from "nsh/desktop";
import { saved } from "../shared/saved";
import { sizeText, speedText } from "../shared/units";
import { type Eyes, itemOf, NET, percent, planOf, readPieces, type Slow, state } from "./bar";
import { alarm, averager, type Battery, DAY, type DiskTold, diskTell, type Limits, type Minute, over, type Sample, type Timed } from "./history";
import { blame, blamed, type Cause, type Incident, keep, merged, recall, spotter } from "./incidents";
import { quiet } from "./quiet";
import { type App, merge, type Process, type Row } from "./rows";
import { follow, isSlow } from "./slow";
import { dayOf } from "./usage";
import { judge, steady, type Verdict } from "./verdict";

/** 监控台最多看最近十五分钟的。 */
const KEEP = 15 * 60_000;
export const live = signal<Timed[]>([]);
export const latest = () => live().at(-1) ?? null;
export const minutes = signal<Minute[]>([]);
export const problem = signal("");
/** 这台电脑读得到哪几样。 */
export const has = signal<Slow[]>([]);
export const listing = signal<{ programs?: Process[]; apps?: App[]; failed?: string } | null>(null);
/** 每个应用的图标只传一次，这里留着。 */
export const icons = signal<Record<string, string>>({});
export const rows = computed(() => {
  const now = listing();
  return now?.programs ? merge(now.programs, now.apps ?? [], icons()) : null;
});
export const pressure = (level: number) => (level >= 4 ? say("严重不足", "Critical") : level >= 2 ? say("偏高", "Under pressure") : say("正常", "Normal"));

export const limits = (): Limits => ({ cpu: Number(setting("cpu") ?? 0), memory: setting("memory") === true, heat: Number(setting("heat") ?? 0), free: Number(setting("free") ?? 0), battery: Number(setting("batteryHeat") ?? 0) });
/** 读得到的才放。 */
export const readable = (slow?: Slow) => !slow || has().includes(slow);

const eyes = signal<Eyes>({ desk: 0, glance: 0, setup: 0, list: 0, proof: 0 });
/** 窗口收起来、藏起来了就没人在看。 */
export const seen = () => { const state = windowState(); return !state || (state.visible && !state.minimized); };
/** 界面开着时用：开着勤快些，关了、收起来了就慢下来。 */
export function watch(what: "desk" | "glance" | "setup" | "list"): void {
  const add = (n: number) => untracked(() => eyes.update((all) => ({ ...all, [what]: all[what] + n })));
  const visible = computed(seen);
  effect(() => {
    if (!visible()) return;
    add(1);
    cleanup(() => {
      add(-1);
      if (what !== "list" || untracked(eyes).list) return;
      // 旧的列表和那句话下次别拿出来
      listing.set(null);
      settle = steady();
      told.set(null);
    });
  });
}

/** 那句话：谁在拖慢电脑。有界面在看才算。 */
const told = signal<Verdict | null>(null);
let settle = steady();
function decide(s: Timed): void {
  const all = untracked(rows);
  if (!untracked(eyes).list || (!all && !untracked(listing)?.failed)) return;
  told.set(settle(judge(s, all ?? [], limits(), isSlow), s.at, all ?? []));
}
/** 刚打开时不知道它忙了多久；出事时记过的，从那时算起。 */
export function verdict(): Verdict | null {
  const now = told();
  const cause: Cause | null = now?.kind === "hog" ? "cpu" : now?.kind === "memory" ? "memory" : null;
  const open = cause && spot.open(cause);
  return now && open && open.at < now.since && (cause === "memory" || open.who[0]?.name === now.row?.name) ? { ...now, since: open.at } : now;
}

const net = menuBar.icon(NET);
/** 主图标里放的：网速单独放了一个的，这里就不重复。 */
export const mainPieces = () => readPieces(setting("bar")).filter((piece) => !net.on() || itemOf(piece) !== "network");
const plan = computed(() => JSON.stringify(planOf(eyes(), [...(menuBar.on() ? mainPieces() : []), ...(net.on() ? ["network.lines" as const] : [])], limits().heat > 0)));
/** 正在听的两件：各样的数，和程序列表。`how` 是照什么听的，变了就换一件。 */
const ears = { stats: { how: "", stop: () => {} }, list: { how: "", stop: () => {} } };
let turn: Promise<unknown> = Promise.resolve();
/** 先开新的再停旧的：Atlas 接着上一次的数减，换快慢时不会断一拍。 */
async function swap(what: keyof typeof ears, how: string, open: () => Promise<() => void>): Promise<void> {
  const old = ears[what];
  if (old.how === how) return;
  ears[what] = { how, stop: how ? await open() : () => {} };
  old.stop();
}
const FAST: StatKind[] = ["cpu", "memory", "disk", "network", "space"];
/** 排着队换，改得再快也不会多出来。 */
function tune(next: string): Promise<unknown> {
  const { every, slow, list } = JSON.parse(next) as ReturnType<typeof planOf>;
  const fell = (code: string) => { for (const one of Object.values(ears)) one.how = ""; problem.set(why(code) || say("程序意外退出", "it quit unexpectedly")); };
  return (turn = turn.then(async () => {
    await swap("stats", JSON.stringify([every, slow]), () => system.stats([...FAST, ...(Object.keys(slow) as Slow[])], { every, slower: slow }, (now) => void take(sampleOf(now)), fell));
    await swap("list", list ? String(list) : "", () => system.stats(["programs"], { every: list }, ({ programs }) => hear(programs), fell));
  }).catch((error: unknown) => problem.set(error instanceof Error ? error.message : String(error))));
}
/** 马上再列一次程序。 */
export function refresh(): void {
  void turn.then(() => { ears.list.stop(); ears.list = { how: "", stop: () => {} }; return tune(untracked(plan)); });
}
/** 还没问到的先空着：磁盘剩多少，系统头一次要算两秒。 */
const sampleOf = (now: Partial<Stats>): Sample => ({
  cpu: now.cpu!.all, cores: now.cpu!.cores, memory: now.memory!, ...now.disk!, ...now.network!, free: now.space?.free ?? 0, size: now.space?.size ?? 0,
  gpu: now.gpu ?? null, heat: now.heat ?? null, power: now.power ?? null, fans: now.fans ?? [], battery: now.battery ?? null, address: now.address ?? null, disks: now.disks ?? [],
});

/** 首页卡片，十秒换一次就够。 */
let carded = 0;
function card(s: Timed): void {
  if (s.at - carded < 9000) return;
  carded = s.at;
  widget.set({
    rows: [
      { id: "cpu", title: say("处理器", "CPU"), note: percent(s.cpu) },
      { id: "memory", title: say("内存", "Memory"), note: `${sizeText(s.memory.used, 1024)}${say("，", ", ")}${pressure(s.memory.pressure)}` },
      { id: "network", title: say("网络", "Network"), note: `↓ ${speedText(s.down)}  ↑ ${speedText(s.up)}` },
      ...(s.gpu === null ? [] : [{ id: "gpu", title: say("显卡", "GPU"), note: percent(s.gpu) }]),
      ...(s.battery?.level === undefined ? [] : [{ id: "battery", title: say("电池", "Battery"), note: `${percent(s.battery.level)}${say("，", ", ")}${state(s.battery)}` }]),
    ],
  });
}

const spot = spotter();
/** 正在出的事里，处理器或内存那件是谁。菜单栏上写名字用。 */
export const current = signal<Incident | null>(null);
/** 看是谁要列两次：第一次没有上回可减，是系统给的一段平均。 */
let proof: { left: number; until: number } | null = null;
let proved = 0;
const AGAIN = 5 * 60_000;
function prove(at: number): void {
  if (proof) return;
  proof = { left: 2, until: at + 15_000 };
  proved = at;
  eyes.update((all) => ({ ...all, proof: 1 }));
}
function enough(): void {
  proof = null;
  eyes.update((all) => ({ ...all, proof: 0 }));
}
const point = () => { const one = spot.open("cpu") ?? spot.open("memory"); current.set(one ? { ...one } : null); };
/** 列到了：把还没过去的几件都记上名字。 */
function learn(all: Row[]): void {
  if (!proof || --proof.left > 0) return;
  enough();
  for (const cause of ["cpu", "memory", "heat", "disk"] as const) {
    const one = spot.open(cause);
    if (!one) continue;
    one.who = merged(cause, one.who, blame(cause, all));
    void keep(one, untracked(icons)).catch((error: unknown) => console.warn(String(error)));
  }
  point();
}
function investigate(s: Timed): void {
  const { begin, end } = spot.see(s, limits());
  for (const one of [...begin, ...end]) void keep(one).catch((error: unknown) => console.warn(String(error)));
  if (begin.length || end.length) point();
  const open = (["cpu", "memory", "heat", "disk"] as const).some((cause) => spot.open(cause));
  // 名字写在菜单栏上时，一分钟看一次还是不是它
  if (begin.length || (open && s.at - proved > (setting("blame") === true && menuBar.on() ? 60_000 : AGAIN))) prove(s.at);
  if (proof && s.at > proof.until) enough(); // 屏幕黑着时不列，不一直等
}

const alarms = { cpu: alarm(), memory: alarm(), heat: alarm(), battery: alarm() };
const disk = saved<DiskTold | null>("diskTold", null);
let diskReady = false;
disk.ready.then(() => (diskReady = true), () => {});
function warn(s: Timed): void {
  if (quiet(s.at)) return;
  const set = limits();
  const now = over(s, set);
  const long = (id: string, first = 5) => Math.max(1, Number(setting(id) ?? first));
  const tell = (id: string, title: string, body = "", command = "processes") => void notify({ id, title, ...(body ? { body } : {}), command });
  const who = (cause: Cause) => blamed(spot.open(cause));
  if (alarms.cpu(now.cpu, long("minutes"), s.at)) tell("cpu", say(`处理器已持续 ${long("minutes")} 分钟高于 ${set.cpu}%`, `CPU has been above ${set.cpu}% for ${long("minutes")} minutes`), who("cpu"));
  if (alarms.memory(now.memory, long("memoryMinutes"), s.at)) tell("memory", say("内存严重不足，关闭几个应用可以加快速度", "Memory is running out. Quitting a few apps will help."), who("memory"));
  if (alarms.heat(now.heat, long("heatMinutes"), s.at)) tell("heat", say(`处理器已持续 ${long("heatMinutes")} 分钟高于 ${set.heat}°`, `The CPU has been above ${set.heat}° for ${long("heatMinutes")} minutes`), who("heat"));
  if (alarms.battery(now.battery, long("batteryMinutes", 10), s.at, (s.battery?.heat ?? 0) < set.battery - 1)) tell("battery", say(`电池已持续 ${long("batteryMinutes", 10)} 分钟高于 ${set.battery}°`, `The battery has been above ${set.battery}° for ${long("batteryMinutes", 10)} minutes`), say("持续高温会加速电池老化。请停止充电，并将电脑移到阴凉处。", "Staying this hot ages the battery faster. Stop charging and move your Mac somewhere cooler."), "power");
  if (!diskReady || !s.size) return;
  const old = untracked(disk);
  const next = diskTell(old, s.free, set.free * 1e9, s.at);
  if (JSON.stringify(next.told) !== JSON.stringify(old)) void disk.set(next.told).catch((error: unknown) => console.warn(String(error)));
  if (next.tell) tell("free", next.tell === "less" ? say(`磁盘空间持续减少，仅剩 ${sizeText(s.free)}`, `Disk space is still shrinking, ${sizeText(s.free)} left`) : say(`磁盘空间仅剩 ${sizeText(s.free)}`, `Only ${sizeText(s.free)} of disk space left`), who("disk"), "desk");
}

/** 满电能装多少，每天记一次，曲线从装上那天开始。 */
let noted = "";
async function note(b: Battery): Promise<void> {
  const day = dayOf(new Date());
  if (!b.full || !b.first || noted === day) return;
  noted = day;
  await db.run([{ sql: "INSERT OR REPLACE INTO days (day, full, cycles) VALUES (?, ?, ?)", params: [day, b.full, b.cycles] }]);
}
const average = averager();
async function take(sample: Sample): Promise<void> {
  const s = { ...sample, at: Date.now() };
  problem.set("");
  live.update((all) => [...all.filter((one) => one.at > s.at - KEEP), s]);
  card(s);
  investigate(s);
  warn(s);
  decide(s);
  if (s.battery) void note(s.battery);
  const done = average(s, s.at);
  if (!done) return;
  minutes.update((all) => [...all.filter((m) => m.at > done.at - DAY), done]);
  await db.run([
    { sql: "INSERT OR REPLACE INTO minutes (at, cpu, memory, down, up) VALUES (?, ?, ?, ?, ?)", params: [done.at, done.cpu, done.memory, done.down, done.up] },
    { sql: "DELETE FROM minutes WHERE at <= ?", params: [done.at - DAY] },
  ]);
}

function hear(message: Stats["programs"]): void {
  if (message.failed !== undefined) {
    // 这次没读到就留着刚才的
    if (eyes().list) listing.update((old) => ({ ...old, failed: why(message.failed!) }));
    return;
  }
  if (Object.keys(message.icons).length) icons.update((all) => ({ ...all, ...message.icons }));
  if (proof) learn(merge(message.programs, message.apps, icons()));
  if (!eyes().list) return;
  listing.set({ programs: message.programs, apps: message.apps });
  const s = untracked(latest);
  if (s) decide(s);
}
/** 量不到了，用户点“重新开始”。 */
export async function restart(): Promise<void> {
  problem.set("");
  await tune(untracked(plan));
}
export async function start(): Promise<void> {
  // 放慢的应用又开了新的进程，跟着放慢
  effect(() => { const all = rows(); if (all) void untracked(() => follow(all)); });
  await db.run([{ sql: "CREATE TABLE IF NOT EXISTS minutes (at INTEGER PRIMARY KEY, cpu REAL, memory REAL, down REAL, up REAL)" }, { sql: "CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, full INTEGER, cycles INTEGER)" }]);
  minutes.set(await db.query<Record<string, number>>("SELECT * FROM minutes ORDER BY at") as unknown as Minute[]);
  for (const one of await recall()) {
    if (one.until) continue;
    // 上次没等到它过去 Atlas 就关了：隔得不久就接着，久了就当那时过去的
    const last = (untracked(minutes).at(-1)?.at ?? 0) * 60_000;
    if (Date.now() - last < 10 * 60_000) spot.resume({ ...one });
    else await keep({ ...one, until: Math.max(one.at, last) });
  }
  void system.kinds().then((all) => has.set(all.filter((kind): kind is Slow => ["gpu", "heat", "power", "fans", "battery"].includes(kind))), (error: unknown) => console.warn(String(error)));
  effect(() => void tune(plan()));
}
