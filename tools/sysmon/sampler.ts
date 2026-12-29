// 取样程序：一直开着，读到的都放在这里。谁在看、菜单栏里放了什么，决定它多勤快。
import { db, menuBar, notify, program, type Running, say, setting, widget } from "atlas-sdk";
import { cleanup, computed, effect, signal, untracked } from "nsh";
import { sizeText, speedText } from "../shared/units";
import { type Eyes, percent, planOf, readPieces, type Slow, state } from "./bar";
import { alarm, averager, type Battery, DAY, type Limits, type Minute, over, type Sample, type Timed } from "./history";
import type { App, Process } from "./processes";
import { dayOf } from "./usage";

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
export const pressure = (level: number) => (level >= 4 ? say("很紧", "Critical") : level >= 2 ? say("有点紧", "Under pressure") : say("正常", "Normal"));

export const limits = (): Limits => ({ cpu: Number(setting("cpu") ?? 0), memory: setting("memory") === true, heat: Number(setting("heat") ?? 0), free: Number(setting("free") ?? 0) });
/** 读得到的才放。 */
export const readable = (slow?: Slow) => !slow || has().includes(slow);

const eyes = signal<Eyes>({ desk: 0, glance: 0, setup: 0, list: 0 });
/** 界面开着时用：开着勤快些，关了就慢下来。 */
export function watch(what: keyof Eyes): void {
  const add = (n: number) => eyes.update((all) => ({ ...all, [what]: all[what] + n }));
  untracked(() => add(1));
  cleanup(() => {
    untracked(() => add(-1));
    if (what === "list" && !untracked(eyes).list) listing.set(null); // 旧的列表下次别拿出来
  });
}

const helper = signal<Running | null>(null);
/** 取样程序重新启动过几次：它不记得原来多勤快，要再说一遍。 */
const born = signal(0);
const plan = computed(() => JSON.stringify(planOf(eyes(), menuBar.on() ? readPieces(setting("bar")) : [], limits().heat > 0)));
/** 马上再取一次。 */
export const refresh = () => void helper()?.send(plan());

/** 首页卡片，十秒换一次就够。 */
let carded = 0;
function card(s: Timed): void {
  if (s.at - carded < 9000) return;
  carded = s.at;
  widget.set({
    rows: [
      { id: "cpu", title: say("处理器", "CPU"), note: percent(s.cpu) },
      { id: "memory", title: say("内存", "Memory"), note: `${sizeText(s.memory.used, 1024)}，${pressure(s.memory.pressure)}` },
      { id: "network", title: say("网络", "Network"), note: `↓ ${speedText(s.down)}  ↑ ${speedText(s.up)}` },
      ...(s.gpu === null ? [] : [{ id: "gpu", title: say("显卡", "GPU"), note: percent(s.gpu) }]),
      ...(s.battery?.level === undefined ? [] : [{ id: "battery", title: say("电池", "Battery"), note: `${percent(s.battery.level)}${say("，", ", ")}${state(s.battery)}` }]),
    ],
  });
}

const alarms = { cpu: alarm(), memory: alarm(), heat: alarm(), free: alarm() };
function warn(s: Timed): void {
  const set = limits();
  const now = over(s, set);
  const long = (id: string) => Math.max(1, Number(setting(id) ?? 5));
  const tell = (id: string, title: string, command = "processes") => void notify({ id, title, command });
  if (alarms.cpu(now.cpu, long("minutes"), s.at)) tell("cpu", say(`处理器已经 ${long("minutes")} 分钟高过 ${set.cpu}%`, `CPU has been above ${set.cpu}% for ${long("minutes")} minutes`));
  if (alarms.memory(now.memory, long("memoryMinutes"), s.at)) tell("memory", say("内存很紧，关掉几个应用会快些", "Memory is running out. Quitting a few apps will help"));
  if (alarms.heat(now.heat, long("heatMinutes"), s.at)) tell("heat", say(`处理器已经 ${long("heatMinutes")} 分钟高过 ${set.heat}°`, `The CPU has been above ${set.heat}° for ${long("heatMinutes")} minutes`));
  // 多出一成才算真的腾出来了
  if (alarms.free(now.free, 0, s.at, s.free > set.free * 1.1e9)) tell("free", say(`磁盘只剩 ${sizeText(s.free)} 了`, `Only ${sizeText(s.free)} of disk space left`), "desk");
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
  warn(s);
  if (s.battery) void note(s.battery);
  const done = average(s, s.at);
  if (!done) return;
  minutes.update((all) => [...all.filter((m) => m.at > done.at - DAY), done]);
  await db.run([
    { sql: "INSERT OR REPLACE INTO minutes (at, cpu, memory, down, up) VALUES (?, ?, ?, ?, ?)", params: [done.at, done.cpu, done.memory, done.down, done.up] },
    { sql: "DELETE FROM minutes WHERE at <= ?", params: [done.at - DAY] },
  ]);
}

type Message = Sample | { has: Slow[] } | { programs?: Process[]; apps?: App[]; icons?: Record<string, string>; failed?: string };
function hear(message: Message): void {
  if ("cpu" in message) return void take(message);
  if ("has" in message) {
    has.set(message.has);
    // 等新程序的编号记好了再和它说
    return void setTimeout(() => born.update((n) => n + 1), 0);
  }
  if (message.icons && Object.keys(message.icons).length) icons.update((all) => ({ ...all, ...message.icons }));
  if (!eyes().list) return;
  // 这次没读到就留着刚才的
  listing.update((old) => (message.failed ? { ...old, failed: message.failed } : { programs: message.programs, apps: message.apps }));
}
export async function start(): Promise<void> {
  effect(() => {
    born();
    void helper()?.send(plan());
  });
  await db.run([{ sql: "CREATE TABLE IF NOT EXISTS minutes (at INTEGER PRIMARY KEY, cpu REAL, memory REAL, down REAL, up REAL)" }, { sql: "CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, full INTEGER, cycles INTEGER)" }]);
  minutes.set(await db.query<Record<string, number>>("SELECT * FROM minutes ORDER BY at") as unknown as Minute[]);
  helper.set(await program.start<Message>("sysmon", [], { message: hear, end: ({ err }) => problem.set(err.trim() || say("它自己退出了", "it quit")), keep: true }));
}
