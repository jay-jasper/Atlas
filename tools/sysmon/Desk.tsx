// 监控台：像车上的仪表盘。上面是表盘和曲线，指针停在哪张图上，所有的数就都是那一刻的；下面是最占资源的程序。
import { accent, Act, Desk, DeskBar, fade, Nothing, page, perform, program, say, Segments, Sheet, Symbol, toast } from "atlas-sdk";
import { Canvas, computed, Image, type JSX, keymap, Scroll, signal, Text, View } from "nsh";
import { sizeText, speedText } from "../shared/units";
import { curve, type Minute, nearest, pieces, type Point, roundTop, type Sample } from "./history";
import { busiest, nameOf, type Process, sorted } from "./processes";

export type Timed = Sample & { at: number };
type Range = "1" | "5" | "15" | "day";
const MINUTE = 60_000;
const SPAN: Record<Range, number> = { "1": MINUTE, "5": 5 * MINUTE, "15": 15 * MINUTE, day: 24 * 60 * MINUTE };
/** 平时十秒取一次，差得再多就是断了。 */
const GAP = 25_000;
const GAP_DAY = 25 * MINUTE;
const percent = (n: number) => `${Math.round(n)}%`;
const clockText = (at: number, seconds: boolean) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}) });
/** 图里两种东西靠位置分（一上一下），颜色只是帮忙：一个用强调色，一个用文字色，哪套主题都分得开。 */
const second = () => fade(page().text, 0.55);

export interface DeskProps {
  /** 从旧到新，最近十五分钟的。 */
  live: () => Timed[];
  minutes: () => Minute[];
  pressure: (level: number) => string;
  problem: () => string;
  /** 开着时每秒取一次。 */
  watch: () => void;
}
export function Dashboard(props: DeskProps) {
  props.watch();
  const programs = busiest();
  const ending = signal<Ending | null>(null);
  const range = signal<Range>("5");
  /** 指针在图的哪里，0 是最左，1 是最右。 */
  const hover = signal<number | null>(null);
  const day = () => range() === "day";
  const latest = () => props.live().at(-1);
  const to = () => latest()?.at ?? 0;
  /** 磁盘和显卡没有一天的记录，看一天时给最近十五分钟的。 */
  const span = (short = false) => SPAN[short && day() ? "15" : range()];
  const pointed = (short = false) => (hover() === null ? null : to() - (1 - hover()!) * span(short));
  const then = (short = false): Timed | null => (pointed(short) === null || (day() && !short) ? (latest() ?? null) : nearest(props.live(), pointed(short)!, GAP));
  const days = computed(() => props.minutes().map((one) => ({ ...one, at: (one.at + 0.5) * MINUTE })));
  const dayThen = () => (day() && hover() !== null ? nearest(days(), pointed()!, GAP_DAY) : undefined);
  const line = (of: (one: Timed) => number | null, ofDay?: (one: Minute) => number): Point[] =>
    day() && ofDay ? curve(days(), ofDay, to() - span(), to()) : curve(props.live(), of, to() - span(!ofDay), to());
  const used = (s: Sample) => (100 * s.memory.used) / Math.max(s.memory.all, 1);
  /** 指着一天里的某一刻时用那一分钟的，其他时候用取到的那次；没有记录就写横线。 */
  const read = <T,>(of: (s: Timed) => T, ofDay: (m: Minute) => T): T | null => {
    const minute = dayThen();
    if (minute !== undefined) return minute && ofDay(minute);
    const sample = then();
    return sample && of(sample);
  };
  const text = (n: number | null, format: (n: number) => string) => (n === null ? "–" : format(n));
  const cpu = () => read((s) => s.cpu, (m) => m.cpu);
  const memory = () => read(used, (m) => m.memory);
  const plot = (short = false) => ({ from: to() - span(short), to: to(), gap: day() && !short ? GAP_DAY : GAP, seconds: !day() || short, hover: hover(), onHover: hover.set });

  const here = { when: "always", scope: "window" } as const;
  const RANGES: { value: Range; title: string }[] = [
    { value: "1", title: say("1 分钟", "1 min") }, { value: "5", title: say("5 分钟", "5 min") }, { value: "15", title: say("15 分钟", "15 min") }, { value: "day", title: say("24 小时", "24 hours") },
  ];
  RANGES.forEach(({ value }, i) => keymap.bind(`mod+${i + 1}`, () => range.set(value), here));
  const about = (s: Timed) =>
    [
      say(`${s.cores.length} 个核心`, `${s.cores.length} cores`), say(`${sizeText(s.memory.all, 1024)} 内存`, `${sizeText(s.memory.all, 1024)} memory`),
      s.fans.length ? say(`风扇 ${s.fans.map((n) => `${n} 转`).join("、")}`, `fans at ${s.fans.map((n) => `${n} rpm`).join(", ")}`) : "",
    ].filter(Boolean).join(say("，", ", "));

  return (
    <Desk>
      <DeskBar clear title={say("监控台", "Monitor desk")} note={!latest() ? "" : props.problem() ? say("取数的程序停了，下面是停之前的", "The helper stopped. These are the last readings") : about(latest()!)}>
        <Segments label={say("看多久的", "Time range")} value={range()} options={RANGES} onChange={range.set} />
      </DeskBar>
      <If when={latest()} else={
        props.problem()
          ? <Nothing symbol="exclamationmark.triangle" title={say("读不到数据", "No readings")} note={say(`取数的程序停了：${props.problem()}。在 Atlas 里停用再启用“系统监控”试试。`, `The helper stopped: ${props.problem()}. Try turning System monitor off and on in Atlas.`)} />
          : <Nothing symbol="gauge.with.dots.needle.33percent" title={say("正在读取…", "Reading…")} />
      }>
        {(now) => (
          <View style={{ flex: 1 }}>
            <Scroll style={{ flex: 1 }}>
              <View style={{ paddingHorizontal: 20, paddingBottom: ending() ? 92 : 24, gap: 14 }}>
                <View style={{ flexDirection: "row", gap: 14 }}>
                  <Sheet style={{ flex: 1, height: 226, padding: 18, flexDirection: "row", gap: 22 }}>
                    <Dial size={164} value={cpu()} label={say("处理器", "CPU")} />
                    <View style={{ flex: 1, gap: 10 }}>
                      <Plot {...plot()} label={say("处理器的走势", "CPU over time")} value={text(cpu(), percent)} lines={[{ points: line((s) => s.cpu, (m) => m.cpu) }]} most={100} top="100%" />
                      <View style={{ marginTop: -6, flexDirection: "row", justifyContent: "space-between" }}>
                        <Text style={{ fontSize: 11, color: page().sub }}>{ago(range())}</Text>
                        <Text style={{ fontSize: 11, color: page().sub }}>{say("现在", "Now")}</Text>
                      </View>
                      <View style={{ gap: 4 }}>
                        <Text style={{ fontSize: 11, color: page().sub }}>{say("每个核心", "Each core")}</Text>
                        <Cores values={then()?.cores ?? now().cores} />
                      </View>
                    </View>
                  </Sheet>
                  <If when={now().gpu !== null}>
                    <Sheet style={{ width: 176, height: 226, padding: 18, gap: 10, alignItems: "center" }}>
                      <Dial size={112} value={then(true)?.gpu ?? null} label={say("显卡", "GPU")} />
                      <Plot {...plot(true)} label={say("显卡的走势", "GPU over time")} value={text(then(true)?.gpu ?? null, percent)} lines={[{ points: line((s) => s.gpu) }]} most={100} />
                    </Sheet>
                  </If>
                </View>

                <View style={{ flexDirection: "row", gap: 14 }}>
                  <Tile title={say("内存", "Memory")} aside={props.pressure((then() ?? now()).memory.pressure)}>
                    <Big>{text(memory(), percent)}</Big>
                    <Plot {...plot()} label={say("内存的走势", "Memory over time")} value={text(memory(), percent)} lines={[{ points: line(used, (m) => m.memory) }]} most={100} />
                    <MemoryBar memory={(then() ?? now()).memory} />
                  </Tile>
                  <Tile title={say("网络", "Network")}>
                    <Pair
                      one={[say("下载", "Down"), text(read((s) => s.down, (m) => m.down), speedText)]}
                      two={[say("上传", "Up"), text(read((s) => s.up, (m) => m.up), speedText)]}
                    />
                    <Plot
                      {...plot()} label={say("网速的走势", "Network over time")} format={speedText}
                      value={say(`下载 ${text(read((s) => s.down, (m) => m.down), speedText)}，上传 ${text(read((s) => s.up, (m) => m.up), speedText)}`, `Down ${text(read((s) => s.down, (m) => m.down), speedText)}, up ${text(read((s) => s.up, (m) => m.up), speedText)}`)}
                      lines={[{ points: line((s) => s.down, (m) => m.down) }, { points: line((s) => s.up, (m) => m.up) }]}
                    />
                  </Tile>
                  <Tile title={say("磁盘", "Disk")} aside={day() ? say("最近 15 分钟", "Last 15 minutes") : ""}>
                    <Pair one={[say("读", "Read"), text(then(true)?.read ?? null, speedText)]} two={[say("写", "Write"), text(then(true)?.write ?? null, speedText)]} />
                    <Plot
                      {...plot(true)} label={say("磁盘读写的走势", "Disk activity over time")} format={speedText}
                      value={say(`读 ${text(then(true)?.read ?? null, speedText)}，写 ${text(then(true)?.write ?? null, speedText)}`, `Read ${text(then(true)?.read ?? null, speedText)}, write ${text(then(true)?.write ?? null, speedText)}`)}
                      lines={[{ points: line((s) => s.read) }, { points: line((s) => s.write) }]}
                    />
                    <If when={now().size > 0}>
                      <View style={{ gap: 6 }}>
                        <Bar parts={[{ share: 1 - now().free / now().size, color: accent() }]} />
                        <Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{say(`还剩 ${sizeText(now().free)}，共 ${sizeText(now().size)}`, `${sizeText(now().free)} free of ${sizeText(now().size)}`)}</Text>
                      </View>
                    </If>
                  </Tile>
                </View>

                <Programs from={programs} end={(process) => ending.set({ process, step: "ask" })} />
              </View>
            </Scroll>
            <If when={ending()}>{(one) => <EndBar ending={one()} change={ending.set} load={programs.load} />}</If>
          </View>
        )}
      </If>
    </Desk>
  );
}
const ago = (range: Range) => ({ "1": say("1 分钟前", "1 min ago"), "5": say("5 分钟前", "5 min ago"), "15": say("15 分钟前", "15 min ago"), day: say("昨天这时", "This time yesterday") })[range];

function Tile(props: { title: string; aside?: string; children?: JSX.Element }) {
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
const Big = (props: { children: string }) => <Text style={{ height: 26, fontSize: 22, lineHeight: 26, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{props.children}</Text>;

/** 一上一下两条线各是什么，现在多少。 */
function Pair(props: { one: [string, string]; two: [string, string] }) {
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
function Cores(props: { values: number[] }) {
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

function Bar(props: { parts: { share: number; color: string }[] }) {
  return (
    <View style={{ height: 8, borderRadius: 4, overflow: "hidden", flexDirection: "row", gap: 2, backgroundColor: fade(page().text, 0.12) }}>
      <Each of={props.parts} key="index">{(part) => <View style={{ height: 8, width: `${Math.min(100, Math.max(0, part().share * 100))}%`, backgroundColor: part().color }} />}</Each>
    </View>
  );
}
function MemoryBar(props: { memory: Sample["memory"] }) {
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
        {key(second, () => say("压缩了", "Compressed"), () => m().compressed)}
        {key(() => fade(page().text, 0.18), () => say("还能用", "Available"), () => Math.max(0, m().all - m().used))}
        <If when={m().swap > 0}><Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{say(`换到磁盘 ${sizeText(m().swap, 1024)}`, `Swapped ${sizeText(m().swap, 1024)}`)}</Text></If>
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
  format?: (n: number) => string;
  hover: number | null;
  onHover: (at: number | null) => void;
}
function Plot(props: PlotProps) {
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
        // 几乎没有流量时，别把一点点抖动画成大浪
        const most = props.most ?? roundTop(Math.max(10_000, biggest));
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

const SHOWN = 25;
function Programs(props: { from: ReturnType<typeof busiest>; end: (process: Process) => void }) {
  const { all, problem } = props.from;
  const by = signal<"cpu" | "memory">("cpu");
  const shown = computed(() => sorted(all() ?? [], by() === "memory").slice(0, SHOWN));
  const most = computed(() => ({ cpu: Math.max(100, ...shown().map((p) => p.cpu)), memory: Math.max(1, ...shown().map((p) => p.memory)) }));
  keymap.bind("mod+s", () => by.set(by() === "cpu" ? "memory" : "cpu"), { when: "always", scope: "window" });
  return (
    <Sheet>
      <View style={{ height: 52, paddingLeft: 16, paddingRight: 12, gap: 10, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderColor: page().shore }}>
        <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("最占资源的程序", "Using the most")}</Text>
        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{problem() && all() ? say("这次没读到，下面是刚才的", "Couldn’t refresh, showing the last list") : say("100% 是占满一个核心", "100% is one full core")}</Text>
        <Segments label={say("按什么排", "Sort by")} value={by()} options={[{ value: "cpu", title: say("按处理器", "By CPU") }, { value: "memory", title: say("按内存", "By memory") }]} onChange={by.set} />
      </View>
      <If when={shown().length} else={
        <Text style={{ padding: 24, fontSize: 13, textAlign: "center", color: page().sub }}>{all() === null && !problem() ? say("正在读取…", "Reading…") : say(`读不到程序列表：${problem()}`, `Couldn’t list programs: ${problem()}`)}</Text>
      }>
        <View role="list" style={{ paddingVertical: 6 }}>
          <Each of={shown()} key={(p) => `${p.pid} ${p.started}`}>
            {(p) => (
              <View hoverStyle={{ backgroundColor: page().selected }} style={{ height: 36, paddingLeft: 16, paddingRight: 10, gap: 12, flexDirection: "row", alignItems: "center" }}>
                <View style={{ width: 20, height: 20 }}>
                  <If when={p().icon} else={<Symbol name="gearshape" size={15} />}><Image src={p().icon} style={{ width: 20, height: 20 }} /></If>
                </View>
                <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{nameOf(p())}</Text>
                <Gauge share={p().cpu / most().cpu} text={`${p().cpu.toFixed(1)}%`} main={by() === "cpu"} />
                <Gauge share={p().memory / most().memory} text={sizeText(p().memory, 1024)} main={by() === "memory"} />
                <View style={{ width: 28 }}>
                  <If when={p().mine}><EndButton title={say(`结束 ${p().name}`, `End ${p().name}`)} onPress={() => props.end(p())} /></If>
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>
    </Sheet>
  );
}

/** 结束一个程序分两步：先请它退出；不肯退，再问要不要强制。 */
interface Ending {
  process: Process;
  step: "ask" | "wait" | "force";
}
/** 浮在最下面，列表滚到哪、怎么重排都看得见。不用 `ask`：那个小窗只在刚从 Atlas 打开工具的一分钟里能弹。 */
function EndBar(props: { ending: Ending; change: (next: Ending | null) => void; load: () => Promise<void> }) {
  const { process } = props.ending;
  const step = () => props.ending.step;
  const end = async (force: boolean) => {
    props.change({ process, step: "wait" });
    try {
      const done = await program.json<boolean>("sysmon", ["end", String(process.pid), process.started, ...(force ? ["force"] : [])], { seconds: 10 });
      if (done) toast(say(`${process.name} 已结束`, `${process.name} ended`));
      else if (force) toast(say("还是没能结束它", "It’s still running"), true);
      props.change(done || force ? null : { process, step: "force" });
    } catch (error) {
      props.change(null);
      throw error;
    }
    await props.load();
  };
  const name = process.name.length > 40 ? `${process.name.slice(0, 39)}…` : process.name;
  return (
    <View style={{ position: "absolute", left: 20, right: 20, bottom: 18, alignItems: "center", pointerEvents: "box-none" }}>
      <View role="alert" style={{ maxWidth: 680, paddingLeft: 20, paddingRight: 10, paddingVertical: 10, gap: 10, borderRadius: 24, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.12)}, 0 10px 32px rgba(0, 0, 0, 0.3)` }}>
        <Text style={{ flexShrink: 1, marginRight: 6, fontSize: 13, lineHeight: 18, numberOfLines: 2, color: page().text }}>
          {step() === "ask" ? say(`结束“${name}”？没保存的内容可能会丢`, `End “${name}”? Unsaved work may be lost`)
            : step() === "wait" ? say(`正在等“${name}”退出…`, `Waiting for “${name}” to quit…`)
            : say(`“${name}”没有退出。强制结束会丢掉没保存的内容`, `“${name}” didn’t quit. Forcing it loses unsaved work`)}
        </Text>
        <If when={step() !== "wait"}>
          <Act title={say("不结束", "Keep running")} onPress={() => props.change(null)} />
          <Act strong title={step() === "force" ? say("强制结束", "Force quit") : say("结束", "End")} onPress={() => perform(() => end(step() === "force"))} />
        </If>
      </View>
    </View>
  );
}
/** 不用 `Act bare`：在真的 Mac 上，点在系统符号正中会被那个原生控件接走，按钮收不到。 */
function EndButton(props: { title: string; onPress: () => void }) {
  return (
    <View role="button" accessibilityLabel={props.title} onPress={props.onPress} hoverStyle={{ backgroundColor: page().shore }} activeStyle={{ opacity: 0.65 }} style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", pointerEvents: "box-only" }}>
      <Symbol name="xmark.circle" size={13} color={page().text} />
    </View>
  );
}

/** 一小条加一个数。按哪样排，哪样用强调色。 */
function Gauge(props: { share: number; text: string; main: boolean }) {
  return (
    <View style={{ width: 150, flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View style={{ width: 70, height: 5, borderRadius: 2.5, overflow: "hidden", backgroundColor: fade(page().text, 0.08) }}>
        <View style={{ height: 5, width: `${Math.min(100, Math.max(0, props.share * 100))}%`, borderRadius: 2.5, backgroundColor: props.main ? accent() : second() }} />
      </View>
      <Text style={{ flex: 1, fontSize: 12, textAlign: "right", fontWeight: props.main ? 600 : 400, fontVariant: ["tabular-nums"], color: props.main ? page().text : page().sub }}>{props.text}</Text>
    </View>
  );
}
