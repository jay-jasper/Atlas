// 监控台。概览先说一句谁在拖慢电脑，下面左边是谁、右边是多少；指针停在哪张图上，所有的数和左边的人就都是那一刻的。
import { accent, Act, Desk, DeskBar, fade, Nothing, page, perform, say, Segments, Sheet, Symbol } from "atlas-sdk";
import { Canvas, computed, type JSX, keymap, Scroll, signal, Text, View } from "nsh";
import { Spark } from "../shared/Spark";
import { sizeText, speedText } from "../shared/units";
import { percent } from "./bar";
import { cells, curve, type Minute, nearest, pieces, type Point, roundTop, type Sample, type Timed } from "./history";
import { Headline, Slowed, stale } from "./Headline";
import { type Incident, incidents, titleOf } from "./incidents";
import { Network } from "./Network";
import { Face, People } from "./People";
import { Power } from "./Power";
import { type Endings, useEnding } from "./processes";
import { latest, live, minutes, pressure, problem, readable, restart, watch } from "./sampler";

type Range = "1" | "5" | "15" | "day";
const MINUTE = 60_000;
const SPAN: Record<Range, number> = { "1": MINUTE, "5": 5 * MINUTE, "15": 15 * MINUTE, day: 24 * 60 * MINUTE };
/** 平时十秒取一次，差得再多就是断了。 */
const GAP = 25_000;
const GAP_DAY = 25 * MINUTE;
const clockText = (at: number, seconds: boolean) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}) });
/** 图里两种东西靠位置分（一上一下），颜色只是帮忙：一个用强调色，一个用文字色，哪套主题都分得开。 */
export const second = () => fade(page().text, 0.55);

const RANGES: { value: Range; title: () => string }[] = [
  { value: "1", title: () => say("1 分钟", "1 min") }, { value: "5", title: () => say("5 分钟", "5 min") }, { value: "15", title: () => say("15 分钟", "15 min") }, { value: "day", title: () => say("24 小时", "24 hours") },
];
/** 几页的图共用：看多久、指针停在哪一刻。 */
function useTime() {
  const range = signal<Range>("5");
  /** 指针在图的哪里，0 是最左，1 是最右。 */
  const hover = signal<number | null>(null);
  const day = () => range() === "day";
  const to = () => latest()?.at ?? 0;
  /** 磁盘和显卡没有一天的记录，看一天时给最近十五分钟的。 */
  const span = (short = false) => SPAN[short && day() ? "15" : range()];
  const pointed = (short = false) => (hover() === null ? null : to() - (1 - hover()!) * span(short));
  const then = (short = false): Timed | null => (pointed(short) === null || (day() && !short) ? latest() : nearest(live(), pointed(short)!, GAP));
  const days = computed(() => minutes().map((one) => ({ ...one, at: (one.at + 0.5) * MINUTE })));
  const dayThen = () => (day() && hover() !== null ? nearest(days(), pointed()!, GAP_DAY) : undefined);
  const line = (of: (one: Timed) => number | null, ofDay?: (one: Minute) => number): Point[] =>
    day() && ofDay ? curve(days(), ofDay, to() - span(), to()) : curve(live(), of, to() - span(!ofDay), to());
  /** 指着一天里的某一刻时用那一分钟的，其他时候用取到的那次；没有记录就写横线。 */
  const read = <T,>(of: (s: Timed) => T, ofDay: (m: Minute) => T): T | null => {
    const minute = dayThen();
    if (minute !== undefined) return minute && ofDay(minute);
    const sample = then();
    return sample && of(sample);
  };
  const plot = (short = false) => ({ from: to() - span(short), to: to(), gap: day() && !short ? GAP_DAY : GAP, seconds: !day() || short, hover: hover(), onHover: hover.set });
  /** 指着过去的哪一刻；没指着、指着最右边，都是现在。 */
  const moment = () => { const at = pointed(); return at === null || to() - at < Math.max(4000, span() / 60) ? null : at; };
  return { range, day, then, line, read, plot, moment };
}
export type Time = ReturnType<typeof useTime>;
/** 没有记录就写横线。 */
export const text = (n: number | null | undefined, format: (n: number) => string) => (n === null || n === undefined ? "–" : format(n));

const PAGES = ["overview", "network", "power"] as const;
type PageName = (typeof PAGES)[number];
/** `page` 是先看哪一页；`devices` 在电源那页的下面。 */
export function Dashboard(props: { page?: string }) {
  watch("desk");
  const ending = useEnding();
  const time = useTime();
  const at = signal<PageName>(props.page === "devices" ? "power" : (PAGES.find((one) => one === props.page) ?? "overview"));
  const turn = (to: PageName) => { ending.cancel(); at.set(to); };
  const here = { when: "always", scope: "window" } as const;
  PAGES.forEach((one, i) => keymap.bind(`mod+${i + 1}`, () => turn(one), here));
  for (const [key, by] of [["mod+[", -1], ["mod+]", 1]] as const) keymap.bind(key, () => time.range.set((RANGES[RANGES.findIndex((one) => one.value === time.range()) + by] ?? RANGES[by < 0 ? 0 : RANGES.length - 1]!).value), here);
  const wanted = signal("");
  const network = (app: string) => { wanted.set(app); turn("network"); };
  return (
    <Desk>
      <DeskBar clear title={say("监控台", "Monitor desk")} note={problem() && latest() && at() !== "overview" ? say(`监控程序已停止。数据时间：${stale(latest()!)}。`, `Monitoring stopped. Readings from ${stale(latest()!).toLowerCase()}.`) : ""}>
        <If when={problem() && at() !== "overview"}><Act title={say("重新启动", "Restart")} onPress={() => perform(restart)} /></If>
        <Segments label={say("页面", "Page")} value={at()} options={[{ value: "overview", title: say("概览", "Overview") }, { value: "network", title: say("网络", "Network") }, { value: "power", title: say("电源", "Power") }]} onChange={(to) => { wanted.set(""); turn(to); }} />
        <Segments label={say("时间范围", "Time range")} value={time.range()} options={RANGES.map(({ value, title }) => ({ value, title: title() }))} onChange={time.range.set} />
      </DeskBar>
      <If when={latest()} else={
        problem()
          ? <Nothing symbol="exclamationmark.triangle" title={say("无法读取数据", "Couldn’t get readings")} note={say(`监控程序已停止：${problem()}`, `Monitoring stopped: ${problem()}`)}><Act strong title={say("重新启动", "Restart")} onPress={() => perform(restart)} /></Nothing>
          : <Nothing symbol="gauge.with.dots.needle.33percent" title={say("正在读取…", "Reading…")} />
      }>
        {(now) => (
          <View style={{ flex: 1 }}>
            <If when={at() === "overview"}><Front time={time} now={now()} ending={ending} network={network} /></If>
            <If when={at() === "network"}><Network time={time} now={now()} find={wanted()} /></If>
            <If when={at() === "power"}><Power time={time} now={now()} below={props.page === "devices"} /></If>
            <If when={ending.now()}><EndBar ending={ending} /></If>
          </View>
        )}
      </If>
    </Desk>
  );
}

/** 不常看的几样收着，这次打开过就一直开着。 */
const more = signal(false);
/** 概览。 */
function Front(props: { time: Time; now: Timed; ending: Endings; network: (app: string) => void }) {
  const { moment } = props.time;
  const wide = signal(1080);
  const past = signal(false);
  const picked = signal<number | null>(null);
  const turn = (to: boolean) => { past.set(to); if (!to) picked.set(null); };
  return (
    <View onLayout={({ bounds }) => wide.set(bounds.size.width)} style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 22, paddingTop: 4, paddingBottom: 12, gap: 10 }}>
        <Headline ending={props.ending} />
        <Slowed />
      </View>
      <View style={{ flex: 1, minHeight: 0, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore }}>
        <People ending={props.ending} moment={moment()} past={past()} turn={turn} picked={picked()} network={props.network} />
        <View style={{ width: wide() < 980 ? 318 : 400, opacity: problem() ? 0.5 : 1, borderLeftWidth: 1, borderColor: page().shore }}>
          <Amounts time={props.time} now={props.now} narrow={wide() < 980} pick={(one) => { past.set(true); picked.set(one.at); }} />
        </View>
      </View>
    </View>
  );
}
/** 一天的记录差半小时以内都算满一天。 */
const to = (range: Range) => Date.now() - SPAN[range] + 30 * MINUTE;
/** 右边：多少。一样一段，用细线分开；表盘只留处理器一个。 */
function Amounts(props: { time: Time; now: Timed; narrow: boolean; pick: (one: Incident) => void }) {
  const { range, day, then, line, read, plot } = props.time;
  const now = () => props.now;
  const used = (s: Sample) => (100 * s.memory.used) / Math.max(s.memory.all, 1);
  const cpu = () => read((s) => s.cpu, (m) => m.cpu);
  const memory = () => read(used, (m) => m.memory);
  const down = () => text(read((s) => s.down, (m) => m.down), speedText);
  const up = () => text(read((s) => s.up, (m) => m.up), speedText);
  const disk = (of: "read" | "write") => text(then(true)?.[of] ?? null, speedText);
  /** 装上还不到一天：写从几点开始记的，不让人以为前面都是 0。 */
  const young = () => { const first = minutes()[0]?.at; return first === undefined || first * MINUTE < to(range()) ? "" : say(`自 ${clockText(first * MINUTE, false)} 起记录`, `Since ${clockText(first * MINUTE, false)}`); };
  const vitals = () => [
    ...(then(true)?.heat == null ? [] : [`${Math.round(then(true)!.heat!)}°`]), ...(then(true)?.power == null ? [] : [`${Math.round(then(true)!.power!)} W`]),
    ...(then(true)?.fans.length ? [say(`${Math.max(...then(true)!.fans)} 转`, `${Math.max(...then(true)!.fans)} rpm`)] : []),
  ];
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 18, paddingBottom: 14 }}>
        <View style={{ paddingVertical: 14, gap: 16, flexDirection: "row", alignItems: "center" }}>
          <Dial size={props.narrow ? 96 : 118} value={cpu()} label={say("处理器", "CPU")} />
          <View style={{ flex: 1, gap: 4 }}>
            <View style={{ height: 78 }}>
              <Plot {...plot()} label={say("处理器的走势", "CPU over time")} value={text(cpu(), percent)} lines={[{ points: line((s) => s.cpu, (m) => m.cpu) }]} most={100} top="100%" />
              <Marks from={plot().from} to={plot().to} pick={props.pick} />
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={{ fontSize: 11, color: page().sub }}>{day() && young() ? young() : ago(range())}</Text>
              <Text style={{ fontSize: 11, color: page().sub }}>{say("现在", "Now")}</Text>
            </View>
          </View>
        </View>
        <Part title={say("内存", "Memory")} main={pressure((then() ?? now()).memory.pressure)} side={text(memory(), percent)}>
          <View style={{ height: 34 }}><Plot {...plot()} label={say("内存的走势", "Memory over time")} value={text(memory(), percent)} lines={[{ points: line(used, (m) => m.memory) }]} most={100} /></View>
          <MemoryBar memory={(then() ?? now()).memory} />
        </Part>
        <Part title={say("网络", "Network")} pair={[[say("下载", "Down"), down()], [say("上传", "Up"), up()]]}>
          <View style={{ height: 46 }}>
            <Plot {...plot()} label={say("网速的走势", "Network over time")} format={speedText} value={say(`下载 ${down()}，上传 ${up()}`, `Down ${down()}, up ${up()}`)} lines={[{ points: line((s) => s.down, (m) => m.down) }, { points: line((s) => s.up, (m) => m.up) }]} />
          </View>
        </Part>
        <Part title={say("磁盘", "Disk")} pair={[[say("读", "Read"), disk("read")], [say("写", "Write"), disk("write")]]}>
          <View style={{ height: 46 }}>
            <Plot {...plot(true)} label={say("磁盘读写的走势", "Disk activity over time")} format={speedText} value={say(`读 ${disk("read")}，写 ${disk("write")}`, `Read ${disk("read")}, write ${disk("write")}`)} lines={[{ points: line((s) => s.read) }, { points: line((s) => s.write) }]} />
          </View>
          <If when={now().size > 0}>
            <View style={{ gap: 6 }}>
              <Bar parts={[{ share: 1 - now().free / now().size, color: accent() }]} />
              <Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{`${say(`剩余 ${sizeText(now().free)}，共 ${sizeText(now().size)}`, `${sizeText(now().free)} free of ${sizeText(now().size)}`)}${day() ? say("。读写为最近 15 分钟的数据", ". Activity covers the last 15 minutes") : ""}`}</Text>
            </View>
          </If>
        </Part>
        <View style={{ height: 44, gap: 14, borderTopWidth: 1, borderColor: page().shore, flexDirection: "row", alignItems: "center" }}>
          <Each of={vitals()} key="index">{(one) => <Text style={{ fontSize: 13, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{one()}</Text>}</Each>
          <View style={{ flex: 1 }} />
          <Act title={more() ? say("收起", "Less") : say("更多", "More")} symbol={more() ? "chevron.up" : "chevron.down"} onPress={() => more.set(!more())} />
        </View>
        <If when={more()}>
          <View style={{ gap: 16 }}>
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 12, color: page().sub }}>{say("每个核心", "Each core")}</Text>
              <Cores values={then()?.cores ?? now().cores} />
            </View>
            <If when={readable("gpu")}>
              <View style={{ gap: 16, flexDirection: "row", alignItems: "center" }}>
                <View style={{ width: 84, gap: 2 }}>
                  <Text style={{ fontSize: 12, color: page().sub }}>{say("显卡", "GPU")}</Text>
                  <Big>{text(then(true)?.gpu, percent)}</Big>
                </View>
                <View style={{ flex: 1, height: 48 }}><Plot {...plot(true)} label={say("显卡的走势", "GPU over time")} value={text(then(true)?.gpu, percent)} lines={[{ points: line((s) => s.gpu) }]} most={100} /></View>
              </View>
            </If>
            <Body then={then(true)} live={live()} />
          </View>
        </If>
      </View>
    </Scroll>
  );
}
/** 一段：名字在左，结论在右；一上一下两条线的，把两个数写在右边。 */
function Part(props: { title: string; main?: string; side?: string; pair?: [[string, string], [string, string]]; children?: JSX.Element }) {
  const one = (part: () => [string, string], color: () => string) => (
    <View style={{ gap: 5, flexDirection: "row", alignItems: "center" }}>
      <View style={{ width: 7, height: 7, borderRadius: 2, backgroundColor: color() }} />
      <Text style={{ fontSize: 12, color: page().sub }}>{part()[0]}</Text>
      <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().text }}>{part()[1]}</Text>
    </View>
  );
  return (
    <View style={{ paddingVertical: 12, gap: 8, borderTopWidth: 1, borderColor: page().shore }}>
      <View style={{ minHeight: 22, columnGap: 12, rowGap: 3, flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
        <Text role="header" style={{ fontSize: 13, color: page().sub }}>{props.title}</Text>
        <If when={props.main}>{(main) => <Text style={{ fontSize: 17, lineHeight: 22, fontWeight: 700, color: page().text }}>{main()}</Text>}</If>
        <View style={{ flexGrow: 1 }} />
        <If when={props.side}>{(side) => <Text style={{ fontSize: 13, fontVariant: ["tabular-nums"], color: page().sub }}>{side()}</Text>}</If>
        <If when={props.pair}>{(pair) => <View style={{ gap: 12, flexDirection: "row" }}>{one(() => pair()[0], accent)}{one(() => pair()[1], second)}</View>}</If>
      </View>
      {props.children}
    </View>
  );
}
/** 曲线上出事的地方放着那个应用的图标，点了翻到那一件。 */
function Marks(props: { from: number; to: number; pick: (one: Incident) => void }) {
  const shown = () => {
    const all = incidents().filter((one) => one.cause === "cpu" && one.at >= props.from && one.at <= props.to);
    // 挤在一起的只留新的
    return all.filter((one, i) => !all.slice(0, i).some((newer) => Math.abs(newer.at - one.at) < (props.to - props.from) / 12));
  };
  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, height: 78, pointerEvents: "box-none" }}>
      <Each of={shown()} key={(one) => String(one.at)}>
        {(one) => (
          <View
            role="button" accessibilityLabel={say(`${titleOf(one())}，${one().who[0]?.name ?? ""}`, `${titleOf(one())}, ${one().who[0]?.name ?? ""}`)} onPress={() => props.pick(one())}
            style={{ position: "absolute", left: `${Math.min(95, Math.max(5, (100 * (one().at - props.from)) / Math.max(props.to - props.from, 1)))}%`, bottom: 3, width: 20, height: 20, marginLeft: -10, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.16)}` }}
          >
            <Face icon={one().who[0]?.icon ?? ""} size={15} />
          </View>
        )}
      </Each>
    </View>
  );
}

export const ago = (range: Range) => ({ "1": say("1 分钟前", "1 min ago"), "5": say("5 分钟前", "5 min ago"), "15": say("15 分钟前", "15 min ago"), day: say("昨天这时", "This time yesterday") })[range];

export function Tile(props: { title: string; aside?: string; children?: JSX.Element }) {
  return (
    <Sheet style={{ flex: 1, height: 214, padding: 16, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text role="header" style={{ flex: 1, fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{props.title}</Text>
        <Text style={{ fontSize: 12, color: page().sub }}>{props.aside ?? ""}</Text>
      </View>
      {props.children}
    </Sheet>
  );
}
export const Big = (props: { children: string }) => <Text style={{ height: 26, fontSize: 22, lineHeight: 26, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{props.children}</Text>;

/** 一上一下两条线各是什么，现在多少。 */
export function Pair(props: { one: [string, string]; two: [string, string] }) {
  const half = (part: () => [string, string], color: () => string) => (
    <View style={{ flex: 1, gap: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: color() }} />
        <Text style={{ fontSize: 12, color: page().sub }}>{part()[0]}</Text>
      </View>
      <Text style={{ fontSize: 16, lineHeight: 20, fontWeight: 600, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().text }}>{part()[1]}</Text>
    </View>
  );
  return <View style={{ flexDirection: "row", gap: 10 }}>{half(() => props.one, accent)}{half(() => props.two, second)}</View>;
}

/** 机身：多热、用多少电、风扇多快。这台电脑读不到的不出现。 */
function Body(props: { then: Timed | null; live: Timed[] }) {
  const one = (of: (s: Timed) => number | null, top: number) => cells(props.live, of, 40, 5000).map((v) => (v === null ? null : Math.min(v, top)));
  const all = () => [
    ...(readable("heat") ? [{ id: "heat", name: say("温度", "Temperature"), of: (s: Timed) => s.heat, top: 110, text: (n: number) => `${Math.round(n)}°` }] : []),
    ...(readable("power") ? [{ id: "power", name: say("整机功率", "Power"), of: (s: Timed) => s.power, top: 0, text: (n: number) => `${Math.round(n)} W` }] : []),
    ...(readable("fans") ? [{ id: "fans", name: say("风扇，转", "Fans, rpm"), of: (s: Timed) => (s.fans.length ? Math.max(...s.fans) : null), top: 0, text: (n: number) => (props.then?.fans.length ?? 0) > 1 ? props.then!.fans.join("  ") : String(n) }] : []),
  ];
  return (
    <View style={{ gap: 14, flexDirection: "row" }}>
      <Each of={all()} key={(row) => row.id}>
        {(row) => {
          const now = () => (props.then ? row().of(props.then) : null);
          return (
            <View role="group" style={{ flex: 1, gap: 3 }}>
              <Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{row().name}</Text>
              <Text style={{ fontSize: 16, lineHeight: 20, fontWeight: 600, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().text }}>{now() === null ? "–" : row().text(now()!)}</Text>
              <Spark height={24} color={accent()} most={row().top || undefined} values={one(row().of, row().top || Infinity)} label={say(`${row().name}的走势`, `${row().name} over time`)} />
            </View>
          );
        }}
      </Each>
    </View>
  );
}

/** 一格一格亮起来的表盘。 */
function Dial(props: { size: number; value: number | null; label: string }) {
  const TICKS = 48;
  return (
    <View role="group" accessibilityLabel={`${props.label} ${props.value === null ? "" : percent(props.value)}`} style={{ width: props.size, height: props.size, alignItems: "center", justifyContent: "center" }}>
      <Canvas
        style={{ position: "absolute", left: 0, top: 0, width: props.size, height: props.size }}
        draw={(cx, { width }) => {
          const middle = width / 2;
          const long = width * 0.1;
          cx.lineCap = "round";
          for (let i = 0; i <= TICKS; i++) {
            // 缺口朝下，从左下转到右下
            const angle = Math.PI * (0.75 + (1.5 * i) / TICKS);
            const on = props.value !== null && (i / TICKS) * 100 <= props.value && props.value >= 0.5;
            const inner = middle - 2 - (i % 12 ? long : long * 1.45);
            cx.lineWidth = width > 130 ? 3 : 2.4;
            cx.strokeStyle = on ? accent() : fade(page().text, 0.16);
            cx.beginPath();
            cx.moveTo(middle + Math.cos(angle) * inner, middle + Math.sin(angle) * inner);
            cx.lineTo(middle + Math.cos(angle) * (middle - 2), middle + Math.sin(angle) * (middle - 2));
            cx.stroke();
          }
        }}
      />
      <Text style={{ fontSize: props.size * 0.23, lineHeight: props.size * 0.28, fontWeight: 700, fontVariant: ["tabular-nums"], color: page().text }}>{props.value === null ? "–" : percent(props.value)}</Text>
      <Text style={{ fontSize: 12, color: page().sub }}>{props.label}</Text>
    </View>
  );
}

/** 每个核一根，往上长。 */
export function Cores(props: { values: number[] }) {
  return (
    <View role="group" accessibilityLabel={say(`每个核心：${props.values.map(percent).join("、")}`, `Each core: ${props.values.map(percent).join(", ")}`)} style={{ height: 40, flexDirection: "row", gap: props.values.length > 16 ? 2 : 5 }}>
      <Each of={props.values} key="index">
        {(value) => (
          <View style={{ flex: 1, height: 40, borderRadius: 4, overflow: "hidden", justifyContent: "flex-end", backgroundColor: fade(page().text, 0.08) }}>
            <View style={{ height: Math.max(2, (value() / 100) * 40), backgroundColor: accent() }} />
          </View>
        )}
      </Each>
    </View>
  );
}

export function Bar(props: { parts: { share: number; color: string }[] }) {
  return (
    <View style={{ height: 8, borderRadius: 4, overflow: "hidden", flexDirection: "row", gap: 2, backgroundColor: fade(page().text, 0.12) }}>
      <Each of={props.parts} key="index">{(part) => <View style={{ height: 8, width: `${Math.min(100, Math.max(0, part().share * 100))}%`, backgroundColor: part().color }} />}</Each>
    </View>
  );
}
export function MemoryBar(props: { memory: Sample["memory"] }) {
  const m = () => props.memory;
  const key = (color: () => string, name: () => string, size: () => number) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
      <View style={{ width: 7, height: 7, borderRadius: 2, backgroundColor: color() }} />
      <Text style={{ fontSize: 11, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{`${name()} ${sizeText(size(), 1024)}`}</Text>
    </View>
  );
  return (
    <View style={{ gap: 6 }}>
      <Bar parts={[{ share: (m().used - m().compressed) / Math.max(m().all, 1), color: accent() }, { share: m().compressed / Math.max(m().all, 1), color: second() }]} />
      <View style={{ height: 32, flexDirection: "row", flexWrap: "wrap", columnGap: 12, rowGap: 2, overflow: "hidden" }}>
        {key(accent, () => say("在用", "In use"), () => m().used - m().compressed)}
        {key(second, () => say("已压缩", "Compressed"), () => m().compressed)}
        {key(() => fade(page().text, 0.18), () => say("可用", "Available"), () => Math.max(0, m().all - m().used))}
        <If when={m().swap > 0}><Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{say(`已交换 ${sizeText(m().swap, 1024)}`, `Swapped ${sizeText(m().swap, 1024)}`)}</Text></If>
      </View>
    </View>
  );
}

interface PlotProps {
  label: string;
  /** 现在显示的数，念给读屏软件。 */
  value: string;
  /** 第二条画在中线下面。 */
  lines: { points: Point[] }[];
  from: number;
  to: number;
  gap: number;
  /** 指着时钟点写不写秒。 */
  seconds: boolean;
  /** 最上面是多少；不写就按里面最大的取整。 */
  most?: number;
  top?: string;
  /** 没写 `most` 时，最上面至少是多少：几乎没有时，别把一点点抖动画成大浪。 */
  least?: number;
  format?: (n: number) => string;
  hover: number | null;
  onHover: (at: number | null) => void;
}
export function Plot(props: PlotProps) {
  let wide = 1;
  return (
    <Canvas
      testID="plot"
      role="image"
      accessibilityLabel={say(`${props.label}，${props.value}`, `${props.label}, ${props.value}`)}
      onLayout={({ bounds }) => void (wide = bounds.size.width)}
      onMouseMove={(e) => props.onHover(Math.min(1, Math.max(0, e.position.x / wide)))}
      onMouseLeave={() => props.onHover(null)}
      style={{ flex: 1, minHeight: 30, alignSelf: "stretch" }}
      draw={(cx, { width, height }) => {
        const mirrored = props.lines.length > 1;
        const biggest = Math.max(0, ...props.lines.flatMap((one) => one.points.map((p) => p.value)));
        const most = props.most ?? roundTop(Math.max(props.least ?? 10_000, biggest));
        const base = mirrored ? height / 2 : height - 1;
        const x = (at: number) => ((at - props.from) / Math.max(props.to - props.from, 1)) * width;
        const rule = (y: number, strength: number) => {
          cx.strokeStyle = fade(page().text, strength);
          cx.lineWidth = 1;
          cx.beginPath();
          cx.moveTo(0, y);
          cx.lineTo(width, y);
          cx.stroke();
        };
        rule(0.5, 0.08);
        if (!mirrored) rule(height / 2, 0.08);
        rule(base, 0.2);
        props.lines.forEach(({ points }, n) => {
          const color = n ? page().text : accent();
          const strength = n ? 0.55 : 1;
          const y = (value: number) => base + (n ? 1 : -1) * (Math.min(value, most) / most) * (base - 2);
          for (const run of pieces(points, props.gap)) {
            const [first, last] = [run[0]!, run.at(-1)!];
            cx.beginPath();
            run.forEach((p, i) => (i ? cx.lineTo(x(p.at), y(p.value)) : cx.moveTo(x(p.at), y(p.value))));
            if (run.length === 1) cx.lineTo(x(first.at) + 1.5, y(first.value));
            cx.strokeStyle = fade(color, strength);
            cx.lineWidth = 1.75;
            cx.lineJoin = "round";
            cx.stroke();
            cx.lineTo(x(last.at), base);
            cx.lineTo(x(first.at), base);
            cx.closePath();
            cx.fillStyle = fade(color, 0.16);
            cx.fill();
          }
          if (props.hover === null) return;
          const at = props.from + props.hover * (props.to - props.from);
          const near = nearest(points, at, props.gap);
          if (!near) return;
          cx.fillStyle = page().water;
          cx.beginPath();
          cx.arc(x(near.at), y(near.value), 5, 0, Math.PI * 2);
          cx.fill();
          cx.fillStyle = fade(color, n ? 0.8 : 1);
          cx.beginPath();
          cx.arc(x(near.at), y(near.value), 3.2, 0, Math.PI * 2);
          cx.fill();
        });
        cx.font = "tabular-nums 10px system-ui";
        cx.textBaseline = "middle";
        cx.fillStyle = page().sub;
        const top = props.top ?? (props.format && props.hover === null ? props.format(most) : "");
        cx.textAlign = "right";
        if (top) cx.fillText(top, width - 1, 8);
        if (props.hover === null) return;
        const at = props.hover * width;
        cx.strokeStyle = fade(page().text, 0.45);
        cx.lineWidth = 1;
        cx.beginPath();
        cx.moveTo(at, 0);
        cx.lineTo(at, height);
        cx.stroke();
        const label = clockText(props.from + props.hover * (props.to - props.from), props.seconds);
        cx.font = "tabular-nums 600 10px system-ui";
        const chip = cx.measureText(label).width + 10;
        const left = Math.min(width - chip, Math.max(0, at - chip / 2));
        cx.fillStyle = page().text;
        cx.beginPath();
        cx.roundRect(left, 0, chip, 16, 4);
        cx.fill();
        cx.fillStyle = page().panel;
        cx.textAlign = "center";
        cx.fillText(label, left + chip / 2, 8.5);
      }}
    />
  );
}

/** 浮在最下面，列表滚到哪、怎么重排都看得见。不用 `ask`：那个小窗只在刚从 Atlas 打开工具的一分钟里能弹。 */
function EndBar(props: { ending: Endings }) {
  const step = () => props.ending.now()?.step;
  const one = () => props.ending.now()?.one;
  const name = () => { const all = one()?.name ?? ""; return all.length > 40 ? `${all.slice(0, 39)}…` : all; };
  const question = () =>
    one()?.app
      ? (one()!.count > 1 ? say(`结束整个“${name()}”？${one()!.count} 个进程会一起关闭。`, `Quit all of “${name()}”? Its ${one()!.count} processes will close together.`) : say(`结束整个“${name()}”？`, `Quit all of “${name()}”?`))
      : say(`结束“${name()}”？未保存的内容可能会丢失。`, `End “${name()}”? Unsaved work may be lost.`);
  return (
    <View style={{ position: "absolute", left: 20, right: 20, bottom: 18, alignItems: "center", pointerEvents: "box-none" }}>
      <View role="alert" style={{ maxWidth: 680, paddingLeft: 20, paddingRight: 10, paddingVertical: 10, gap: 10, borderRadius: 24, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.12)}, 0 10px 32px rgba(0, 0, 0, 0.3)` }}>
        <Text style={{ flexShrink: 1, marginRight: 6, fontSize: 13, lineHeight: 18, numberOfLines: 2, color: page().text }}>
          {step() === "ask" ? question()
            : step() === "wait" ? say(`正在等待“${name()}”退出…`, `Waiting for “${name()}” to quit…`)
            : props.ending.now()?.blunt ? say(`强制结束“${name()}”？未保存的内容会丢失。`, `Force “${name()}” to quit? Unsaved work will be lost.`)
            : say(`“${name()}”没有退出，可能正在询问是否保存。强制结束会丢失未保存的内容。`, `“${name()}” didn’t quit. It may be asking you to save. Forcing it to quit loses unsaved work.`)}
        </Text>
        <If when={step() !== "wait"}>
          <Act title={say("继续运行", "Keep running")} onPress={props.ending.cancel} />
          <Act strong title={step() === "force" ? say("强制结束", "Force quit") : say("结束", "End")} onPress={() => perform(props.ending.go)} />
        </If>
      </View>
    </View>
  );
}
