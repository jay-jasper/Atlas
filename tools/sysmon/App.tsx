import { colors, db, List, notify, openCommand, program, type Running, say, searchText, setChrome, setting, toast, tool, widget } from "atlas-sdk";
import { cleanup, computed, effect, Image, Scroll, signal, Text, View } from "nsh";
import { endProcess } from "../shared/end";
import { Spark } from "../shared/Spark";
import { sizeText, speedText } from "../shared/units";
import { Dashboard, type Timed } from "./Desk";
import { alarm, averager, DAY, type Minute, type Sample, slots } from "./history";
import { busiest, nameOf, sorted } from "./processes";

const LIVE = 60;
/** 监控台最多看最近十五分钟的。 */
const KEEP = 15 * 60_000;
const latest = signal<Sample | null>(null);
const live = signal<Timed[]>([]);
const problem = signal("");
const minutes = signal<Minute[]>([]);
const percent = (n: number) => `${Math.round(n)}%`;
const memoryText = (s: Sample) => `${sizeText(s.memory.used, 1024)} / ${sizeText(s.memory.all, 1024)}`;
const pressure = (level: number) => (level >= 4 ? say("很紧", "Critical") : level >= 2 ? say("有点紧", "Under pressure") : say("正常", "Normal"));

function show(s: Sample): void {
  widget.set({
    rows: [
      { id: "cpu", title: say("处理器", "CPU"), note: percent(s.cpu) },
      { id: "memory", title: say("内存", "Memory"), note: `${sizeText(s.memory.used, 1024)}，${pressure(s.memory.pressure)}` },
      { id: "network", title: say("网络", "Network"), note: `↓ ${speedText(s.down)}  ↑ ${speedText(s.up)}` },
      ...(s.gpu === null ? [] : [{ id: "gpu", title: say("显卡", "GPU"), note: percent(s.gpu) }]),
    ],
  });
}
const average = averager();
const [cpuAlarm, memoryAlarm] = [alarm(), alarm()];
async function take(s: Sample): Promise<void> {
  const now = Date.now();
  latest.set(s);
  problem.set("");
  live.update((all) => [...all.filter((one) => one.at > now - KEEP), { ...s, at: now }]);
  show(s);
  const long = Math.max(1, Number(setting("minutes") ?? 5));
  const limit = Number(setting("cpu") ?? 0);
  if (cpuAlarm(limit > 0 && s.cpu > limit, long, now)) void notify({ id: "cpu", title: say(`处理器已经 ${long} 分钟高过 ${limit}%`, `CPU has been above ${limit}% for ${long} minutes`), command: "processes" });
  if (memoryAlarm(setting<boolean>("memory") === true && s.memory.pressure >= 4, long, now)) void notify({ id: "memory", title: say("内存很紧，关掉几个应用会快些", "Memory is running out. Quitting a few apps will help"), command: "processes" });
  const done = average(s, now);
  if (!done) return;
  minutes.update((all) => [...all.filter((m) => m.at > done.at - DAY), done]);
  await db.run([
    { sql: "INSERT OR REPLACE INTO minutes (at, cpu, memory, down, up) VALUES (?, ?, ?, ?, ?)", params: [done.at, done.cpu, done.memory, done.down, done.up] },
    { sql: "DELETE FROM minutes WHERE at <= ?", params: [done.at - DAY] },
  ]);
}
let helper: Running | undefined;
/** 有几个界面开着。开着时每秒取一次，都关了回到十秒一次：首页卡片和提醒还要用。 */
let watching = 0;
const pace = () => void helper?.send({ every: watching ? 1 : 10 });
function watch(): void {
  watching++;
  pace();
  cleanup(() => {
    watching--;
    pace();
  });
}
async function start(): Promise<void> {
  await db.run([{ sql: "CREATE TABLE IF NOT EXISTS minutes (at INTEGER PRIMARY KEY, cpu REAL, memory REAL, down REAL, up REAL)" }]);
  minutes.set(await db.query<Record<string, number>>("SELECT * FROM minutes ORDER BY at") as unknown as Minute[]);
  helper = await program.start<Sample>("sysmon", [], { message: (s) => void take(s), end: ({ err }) => problem.set(err.trim() || say("它自己退出了", "it quit")), keep: true });
  if (watching) pace(); // 界面比程序先开好
}

/** 一项：名字、现在多少、最近一分钟和 24 小时的走势。 */
function Meter(props: { name: string; value: string; note?: string; now: number[]; day?: (number | null)[]; most?: number }) {
  return (
    <View role="group" style={{ flex: 1, gap: 4 }}>
      <Text style={{ fontSize: 12, color: colors().sub }}>{props.name}</Text>
      <Text style={{ fontSize: 22, fontWeight: 600, color: colors().text }}>{props.value}</Text>
      <Text style={{ fontSize: 12, height: 16, color: colors().sub }}>{props.note ?? ""}</Text>
      <Spark height={44} most={props.most} values={wide() && props.day ? props.day : [...Array<null>(Math.max(0, LIVE - props.now.length)).fill(null), ...props.now]} label={say(`${props.name}的走势`, `${props.name} over time`)} />
    </View>
  );
}
const wide = signal(false);

function Overview() {
  watch();
  effect(() =>
    setChrome({
      search: false, title: say("系统监控", "System monitor"), status: wide() ? say("最近 24 小时", "Last 24 hours") : say("最近一分钟", "Last minute"),
      actions: [
        { title: wide() ? say("看最近一分钟", "Show the last minute") : say("看最近 24 小时", "Show the last 24 hours"), run: () => wide.set(!wide()) },
        { title: say("最忙的进程", "Busiest processes"), shortcut: "mod+p", run: () => openCommand("processes") },
      ],
    }),
  );
  const day = (of: (m: Minute) => number) => slots(minutes(), of, Date.now());
  const recent = (of: (s: Sample) => number) => live().slice(-LIVE).map(of);
  return (
    <Scroll style={{ flex: 1 }}>
      <If when={latest()} else={<Text style={{ padding: 24, fontSize: 13, color: colors().sub }}>{say("正在读取…", "Reading…")}</Text>}>
        {(s) => (
          <View style={{ paddingHorizontal: 24, paddingVertical: 12, gap: 24 }}>
            <View style={{ flexDirection: "row", gap: 28 }}>
              <Meter name={say("处理器", "CPU")} value={percent(s().cpu)} note={say(`${s().cores.length} 个核心，最忙的 ${percent(Math.max(0, ...s().cores))}`, `${s().cores.length} cores, busiest ${percent(Math.max(0, ...s().cores))}`)} most={100} now={recent((x) => x.cpu)} day={day((m) => m.cpu)} />
              <Meter name={say("内存", "Memory")} value={percent((100 * s().memory.used) / s().memory.all)} note={`${memoryText(s())}，${pressure(s().memory.pressure)}`} most={100} now={recent((x) => (100 * x.memory.used) / x.memory.all)} day={day((m) => m.memory)} />
            </View>
            <View style={{ flexDirection: "row", gap: 28 }}>
              <Meter name={say("下载", "Download")} value={speedText(s().down)} now={recent((x) => x.down)} day={day((m) => m.down)} />
              <Meter name={say("上传", "Upload")} value={speedText(s().up)} now={recent((x) => x.up)} day={day((m) => m.up)} />
            </View>
            <View style={{ flexDirection: "row", gap: 28 }}>
              <Meter name={say("磁盘读写", "Disk activity")} value={speedText(s().read + s().write)} note={say(`读 ${speedText(s().read)}，写 ${speedText(s().write)}`, `Read ${speedText(s().read)}, write ${speedText(s().write)}`)} now={recent((x) => x.read + x.write)} />
              <If when={s().gpu !== null} else={<View style={{ flex: 1 }} />}>
                <Meter name={say("显卡", "GPU")} value={percent(s().gpu ?? 0)} most={100} now={recent((x) => x.gpu ?? 0)} />
              </If>
            </View>
            <Text style={{ fontSize: 13, lineHeight: 20, color: colors().sub }}>
              {[
                say(`磁盘还剩 ${sizeText(s().free)}，共 ${sizeText(s().size)}`, `${sizeText(s().free)} free of ${sizeText(s().size)}`),
                s().memory.swap > 0 ? say(`换到磁盘上的内存 ${sizeText(s().memory.swap, 1024)}`, `${sizeText(s().memory.swap, 1024)} swapped to disk`) : "",
                s().fans.length ? say(`风扇 ${s().fans.map((n) => `${n} 转`).join("、")}`, `Fans ${s().fans.map((n) => `${n} rpm`).join(", ")}`) : "",
              ].filter(Boolean).join("\n")}
            </Text>
          </View>
        )}
      </If>
    </Scroll>
  );
}

function Processes() {
  const { all, problem: missing, load } = busiest();
  const byMemory = signal(false);
  const shown = computed(() =>
    sorted((all() ?? []).filter((p) => `${p.name} ${p.app}`.toLowerCase().includes(searchText().trim().toLowerCase())), byMemory()).slice(0, 40),
  );
  return (
    <List
      items={shown()}
      loading={all() === null && !missing()}
      id={(p) => `${p.pid} ${p.started}`}
      title={nameOf}
      detail={(p) => `${p.cpu.toFixed(1)}%    ${sizeText(p.memory, 1024)}`}
      icon={(p) => <If when={p.icon} else={<View style={{ width: 24 }} />}><Image src={p.icon} style={{ width: 24, height: 24 }} /></If>}
      selectFirst={searchText() !== ""}
      placeholder={say("找一个进程", "Find a process")}
      status={byMemory() ? say("按内存排", "Sorted by memory") : say("按处理器排", "Sorted by CPU")}
      empty={all() === null ? missing() : say("没有找到", "Nothing found")}
      actions={(p) => (p.mine ? [{ title: say("结束进程", "End process"), run: async () => {
        const done = await endProcess("sysmon", p.name, p.pid, p.started);
        if (done !== null) toast(done ? say(`${p.name} 已结束`, `${p.name} ended`) : say("还是没能结束它", "It’s still running"), !done);
        await load();
      } }] : [])}
      always={[{ title: byMemory() ? say("按处理器排", "Sort by CPU") : say("按内存排", "Sort by memory"), shortcut: "mod+s", run: () => byMemory.set(!byMemory()) }]}
    />
  );
}

widget.onPick(() => openCommand("overview"));
tool({
  overview: { view: () => <Overview /> },
  desk: {
    window: {
      title: () => say("监控台", "Monitor desk"), width: 1080, height: 780, minWidth: 860, minHeight: 520,
      view: () => <Dashboard live={() => live()} minutes={() => minutes()} pressure={pressure} problem={() => problem()} watch={watch} />,
    },
  },
  processes: { view: () => <Processes /> },
}, () => void start().catch((error: unknown) => problem.set(error instanceof Error ? error.message : String(error))));
