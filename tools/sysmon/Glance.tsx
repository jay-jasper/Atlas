// 点菜单栏图标开的小窗：先说一句谁在拖慢电脑，接着最忙的三个，再每样一行；点一行，下面出来它的细节。
import { accent, Act, fade, inkOn, menuBar, openSettings, openWindow, page, perform, say, Symbol } from "atlas-sdk";
import { keymap, type JSX, signal, Text, View } from "nsh";
import { Spark } from "../shared/Spark";
import { sizeText, speedText } from "../shared/units";
import { percent, short, state, used } from "./bar";
import { Bar, Cores, MemoryBar, Pair, Plot } from "./Desk";
import { Headline, Slowed } from "./Headline";
import { HealthLine } from "./Health";
import { cells, curve, nearest, type Timed } from "./history";
import { asking, devices, levels, old } from "./devices";
import { busy, recording, stopped, using } from "./net";
import { Picture } from "./Network";
import { Icon } from "./People";
import { busiest, type Endings, endTitle, type Row, sorted, useEnding } from "./processes";
import { latest, live, pressure, problem, readable, restart, verdict, watch } from "./sampler";

type Line = "cpu" | "memory" | "network" | "gpu" | "disk" | "power";
/** 点过哪一行，下次打开还看它。没点过就都收着。 */
const picked = signal<Line | null>(null);
const FIVE = 5 * 60_000;
/** 正看着哪一样，监控台就打开哪一页。 */
const DESK: Partial<Record<Line, string>> = { network: "network", power: "power" };
const TOP = 5;
/** 那句话下面先列几个。 */
const FIRST = 3;
const ROW = 32;

export function Glance() {
  watch("glance");
  const programs = busiest();
  const ending = useEnding();
  const lines = (): Line[] => ["cpu", "memory", "network", ...(readable("gpu") ? ["gpu" as const] : []), "disk", ...(readable("battery") || asking() ? ["power" as const] : [])];
  const view = picked;
  /** 再点一下就收起来。 */
  const pick = (line: Line, again = false) => { ending.cancel(); picked.set(again && picked() === line ? null : line); };
  const step = (by: number) => { const all = lines(); pick(all[Math.min(all.length - 1, Math.max(0, picked() === null ? 0 : all.indexOf(picked()!) + by))]!); };
  for (const [key, by] of [["down", 1], ["up", -1]] as const) keymap.bind(key, () => step(by), { when: "always", scope: "window" });
  /** 那句话里点的“结束”，问的也在那一行；它不在前三个里时没有行可以问。 */
  const above = () => { const one = ending.now()?.one; return one && one.pid === verdict()?.row?.pid && !sorted(programs.all() ?? [], false).slice(0, FIRST).some((row) => row.pid === one.pid) ? one : undefined; };
  return (
    <If when={latest()} else={
      <View style={{ padding: 24, gap: 12, alignItems: "center" }}>
        <Text style={{ fontSize: 13, lineHeight: 19, textAlign: "center", color: page().sub }}>{problem() ? say(`监控程序已停止：${problem()}`, `Monitoring stopped: ${problem()}`) : say("正在读取…", "Reading…")}</Text>
        <If when={problem()}><Act strong title={say("重新启动", "Restart")} onPress={() => perform(restart)} /></If>
      </View>
    }>
      {(now) => (
        <View>
          <View style={{ paddingLeft: 14, paddingRight: 12, paddingTop: 10, paddingBottom: 6, gap: 8 }}><Headline small ending={ending} /><Slowed /></View>
          <If when={above()}>{(one) => <Asked name={one().name} ending={ending} />}</If>
          <Apps from={programs} ending={ending} by="cpu" count={FIRST} />
          <View style={{ marginTop: 6, paddingTop: 5, borderTopWidth: 1, borderColor: fade(page().text, 0.1), opacity: problem() ? 0.5 : 1 }}>
            <Each of={lines()}>{(line) => <Meter line={line()} now={now()} on={picked() === line()} onPress={() => pick(line(), true)} />}</Each>
          </View>
          <View style={{ marginTop: 5, paddingTop: view() ? 12 : 0, paddingBottom: view() ? 8 : 0, borderTopWidth: view() ? 1 : 0, borderColor: fade(page().text, 0.1) }}>
            <If when={view() === "cpu"}>
              <Pad>
                <View style={{ height: 72 }}><Plot from={now().at - FIVE} to={now().at} gap={25_000} seconds hover={null} onHover={() => {}} label={say("处理器最近 5 分钟", "CPU, last 5 minutes")} value={percent(now().cpu)} lines={[{ points: curve(live(), (one) => one.cpu, now().at - FIVE, now().at, 100) }]} most={100} top="100%" /></View>
                <Cores values={now().cores} />
              </Pad>
            </If>
            <If when={view() === "memory"}>
              <Pad><MemoryBar memory={now().memory} /></Pad>
              <Apps from={programs} ending={ending} by="memory" count={TOP} />
            </If>
            <If when={view() === "network"}><Pad><HealthLine /><Flow now={now()} up /></Pad><If when={recording()}><Users /></If></If>
            <If when={view() === "gpu"}><Pad><Flow now={now()} /></Pad></If>
            <If when={view() === "power"}><Pad><Charge now={now()} /></Pad></If>
            <If when={view() === "disk"}>
              <Pad>
                <Each of={now().disks.length ? now().disks : now().size ? [{ name: say("磁盘", "Disk"), free: now().free, size: now().size }] : []} key="index">
                  {(disk) => (
                    <View role="group" style={{ paddingBottom: 6, gap: 6 }}>
                      <View style={{ flexDirection: "row", gap: 10 }}>
                        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().text }}>{disk().name}</Text>
                        <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{say(`剩余 ${sizeText(disk().free)}，共 ${sizeText(disk().size)}`, `${sizeText(disk().free)} free of ${sizeText(disk().size)}`)}</Text>
                      </View>
                      <Bar parts={[{ share: 1 - disk().free / Math.max(disk().size, 1), color: accent() }]} />
                    </View>
                  )}
                </Each>
              </Pad>
            </If>
          </View>
          <View style={{ height: 46, paddingLeft: 16, paddingRight: 9, gap: 12, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: fade(page().text, 0.1) }}>
            <Vital symbol="thermometer.medium" name={say("处理器温度", "CPU temperature")} value={now().heat === null ? "" : `${Math.round(now().heat!)}°`} />
            <Vital symbol="bolt" name={say("整机功率", "Power")} value={now().power === null ? "" : `${Math.round(now().power!)} W`} />
            <Vital symbol="fanblades" name={say("风扇", "Fan")} value={now().fans.length ? String(Math.max(...now().fans)) : ""} />
            <View style={{ flex: 1 }} />
            <Act title={say("监控台", "Desk")} onPress={() => { menuBar.close(); openWindow("desk", { id: DESK[view() ?? "cpu"] ?? "overview" }); }} />
            <Act bare symbol="gearshape" title={say("设置", "Settings")} onPress={() => { menuBar.close(); openSettings(); }} />
          </View>
        </View>
      )}
    </If>
  );
}
const Pad = (props: { children?: JSX.Element }) => <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>{props.children}</View>;
const number = { fontSize: 13, fontVariant: ["tabular-nums" as const] };

function Vital(props: { symbol: string; name: string; value: string }) {
  return (
    <If when={props.value}>
      <View accessible accessibilityLabel={`${props.name} ${props.value}`} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Symbol name={props.symbol} size={11} />
        <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().text }}>{props.value}</Text>
      </View>
    </If>
  );
}

/** 一行仪表：名字、样子、现在多少。选着的只在左边画一条细线。 */
function Meter(props: { line: Line; now: Timed; on: boolean; onPress: () => void }) {
  const s = () => props.now;
  const name = () => ({ cpu: say("处理器", "CPU"), memory: say("内存", "Memory"), network: say("网络", "Network"), gpu: say("显卡", "GPU"), disk: say("磁盘", "Disk"), power: s().battery ? say("电池", "Battery") : say("设备", "Devices") })[props.line];
  const value = () => ({ cpu: percent(s().cpu), memory: pressure(s().memory.pressure), network: `↓ ${short(s().down)}`, gpu: s().gpu === null ? "–" : percent(s().gpu!), disk: s().size ? say(`剩余 ${short(s().free)}`, `${short(s().free)} free`) : "–", power: s().battery?.level === undefined ? "" : percent(s().battery!.level!) })[props.line];
  const more = () => ({ memory: percent(100 * used(s())), network: `↑ ${short(s().up)}`, disk: say(`读 ${short(s().read)}  写 ${short(s().write)}`, `R ${short(s().read)}  W ${short(s().write)}`), cpu: "", gpu: "", power: s().battery ? state(s().battery!) : say(`${devices().filter((d) => !old(d)).length} 个`, String(devices().filter((d) => !old(d)).length)) })[props.line];
  return (
    <View
      role="button" accessibilityLabel={[name(), more(), value()].filter(Boolean).join(say("，", ", "))} accessibilityState={{ selected: props.on }}
      onPress={props.onPress} hoverStyle={{ backgroundColor: fade(page().text, 0.06) }}
      style={{ height: 36, paddingHorizontal: 16, gap: 10, flexDirection: "row", alignItems: "center" }}
    >
      <View style={{ position: "absolute", left: 6, top: 10, width: 3, height: 16, borderRadius: 1.5, backgroundColor: props.on ? accent() : "transparent" }} />
      <Text style={{ width: 60, fontSize: 13, numberOfLines: 1, color: page().text }}>{name()}</Text>
      <View style={{ flex: 1, justifyContent: "center" }}>
        <If when={props.line === "cpu" || props.line === "gpu"}>
          <Spark height={20} most={100} color={accent()} values={cells(live(), (one) => (props.line === "cpu" ? one.cpu : one.gpu), 60, FIVE / 60)} label={say("最近 5 分钟", "Last 5 minutes")} />
        </If>
        <If when={props.line === "memory"}><Bar parts={[{ share: used(s()), color: accent() }]} /></If>
        <If when={props.line === "network" || props.line === "disk" || props.line === "power"}><Text style={{ ...number, fontSize: 12, textAlign: "right", numberOfLines: 1, color: page().sub }}>{more()}</Text></If>
      </View>
      <If when={props.line === "memory"}><Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{more()}</Text></If>
      <Text style={{ ...number, minWidth: 58, textAlign: "right", numberOfLines: 1, fontWeight: 600, color: page().text }}>{value()}</Text>
    </View>
  );
}

/** 网络（一上一下两条）或显卡最近五分钟的曲线。 */
function Flow(props: { now: Timed; up?: boolean }) {
  const hover = signal<number | null>(null);
  const to = () => props.now.at;
  const then = () => (hover() === null ? props.now : nearest(live(), to() - (1 - hover()!) * FIVE, 25_000));
  const line = (of: (s: Timed) => number | null) => ({ points: curve(live(), of, to() - FIVE, to(), 100) });
  const text = (n: number | null | undefined, format: (n: number) => string) => (n === null || n === undefined ? "–" : format(n));
  const down = () => text(then()?.down, speedText);
  const up = () => text(then()?.up, speedText);
  const common = () => ({ from: to() - FIVE, to: to(), gap: 25_000, seconds: true, hover: hover(), onHover: hover.set });
  return (
    <View style={{ gap: 8 }}>
      <If when={props.up} else={
        <View style={{ height: 84 }}><Plot {...common()} label={say("显卡最近 5 分钟", "GPU, last 5 minutes")} value={text(then()?.gpu, percent)} lines={[line((s) => s.gpu)]} most={100} top={text(then()?.gpu, percent)} /></View>
      }>
        <Pair one={[say("下载", "Down"), down()]} two={[say("上传", "Up"), up()]} />
        <View style={{ height: 96 }}><Plot {...common()} label={say("网速最近 5 分钟", "Network, last 5 minutes")} value={say(`下载 ${down()}，上传 ${up()}`, `Down ${down()}, up ${up()}`)} lines={[line((s) => s.down), line((s) => s.up)]} format={speedText} /></View>
        <If when={props.now.address}>
          {(address) => (
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Text style={{ flex: 1, fontSize: 12, color: page().sub }}>{say("本地地址", "Local address")}</Text>
              <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], userSelect: "text", color: page().text }}>{address()}</Text>
            </View>
          )}
        </If>
      </If>
    </View>
  );
}

/** 开了按应用记用量时，这会儿谁在用网。 */
function Users() {
  const top = () => busy(using() ?? []).slice(0, TOP);
  return (
    <View role="list" accessibilityLabel={say("正在使用网络的应用", "Apps using the network")} style={{ minHeight: TOP * ROW }}>
      <If when={top().length} else={<Text style={{ paddingHorizontal: 16, paddingVertical: 8, fontSize: 12, lineHeight: 17, color: page().sub }}>{stopped() ? say(`按应用记录已停止：${stopped()}`, `Per-app recording stopped: ${stopped()}`) : using() ? say("目前没有应用使用网络", "No apps are using the network right now") : say("正在检测使用网络的应用，约需十秒…", "Checking which apps are using it, about ten seconds…")}</Text>}>
        <Each of={top()} key={(one) => one.app}>
          {(one) => (
            <View style={{ height: ROW, paddingHorizontal: 16, gap: 8, flexDirection: "row", alignItems: "center" }}>
              <Picture app={one().app} />
              <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{one().app}</Text>
              <Text style={{ ...number, fontSize: 12, minWidth: 52, textAlign: "right", color: page().text }}>{`↓ ${short(one().down)}`}</Text>
              <Text style={{ ...number, fontSize: 12, minWidth: 52, textAlign: "right", color: page().sub }}>{`↑ ${short(one().up)}`}</Text>
            </View>
          )}
        </Each>
      </If>
    </View>
  );
}
/** 电池充放多少、多热，和蓝牙设备还剩多少。 */
function Charge(props: { now: Timed }) {
  const b = () => props.now.battery;
  const line = (name: string, value: string) => (
    <View style={{ minHeight: 22, gap: 10, flexDirection: "row", alignItems: "center" }}>
      <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{name}</Text>
      <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().text }}>{value}</Text>
    </View>
  );
  return (
    <View>
      <If when={b()}>
        {(one) => (
          <View>
            {line(say("现在", "Now"), Math.abs(one().watts) < 0.1 ? say("无充放电", "Idle") : one().watts > 0 ? say(`充入 ${one().watts.toFixed(1)} W`, `${one().watts.toFixed(1)} W in`) : say(`消耗 ${(-one().watts).toFixed(1)} W`, `${(-one().watts).toFixed(1)} W out`))}
            <If when={one().heat}>{(heat) => line(say("电池温度", "Battery temperature"), `${heat().toFixed(1)}°`)}</If>
            {line(say("循环次数", "Cycles"), String(one().cycles))}
          </View>
        )}
      </If>
      <If when={asking()}>
        <Each of={devices().filter((d) => !old(d)).slice(0, 6)} key={(d) => d.name}>{(d) => line(d().name, levels(d()))}</Each>
      </If>
    </View>
  );
}

function Apps(props: { from: ReturnType<typeof busiest>; ending: Endings; by: "cpu" | "memory"; count: number }) {
  /** 鼠标在上面，或者正在问要不要结束时，顺序不变：不能刚要点，那一行就换成了别人。 */
  const held = signal<Row[] | null>(null);
  const asked = () => props.ending.now()?.one;
  const rows = () => {
    const all = props.from.all() ?? [];
    const keep = held();
    if (!keep) return sorted(all, props.by === "memory").slice(0, props.count);
    return keep.flatMap((old) => all.find((row) => row.id === old.id) ?? (asked()?.pid === old.pid ? [old] : []));
  };
  let inside = false;
  const hover = (on: boolean) => {
    inside = on;
    if (on) held.update((old) => old ?? rows());
    else if (!asked()) held.set(null);
  };
  const done = async (run: () => unknown) => {
    await run();
    if (!inside && !asked()) held.set(null);
  };
  return (
    <View role="list" onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)} style={{ minHeight: props.count * ROW }}>
      <If when={rows().length} else={<Text style={{ paddingHorizontal: 16, paddingVertical: 8, fontSize: 12, lineHeight: 17, color: page().sub }}>{props.from.problem() ? say(`无法获取程序列表：${props.from.problem()}`, `Couldn’t list programs: ${props.from.problem()}`) : say("正在读取…", "Reading…")}</Text>}>
        <Each of={rows()} key={(row) => row.id}>
          {(row) => {
            const step = () => (asked()?.pid === row().pid ? props.ending.now()!.step : null);
            return (
              <View class="group" hoverStyle={{ backgroundColor: fade(page().text, 0.06) }} style={{ height: ROW, paddingLeft: 16, paddingRight: 16, gap: 8, flexDirection: "row", alignItems: "center" }}>
                <Icon of={row()} />
                <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>
                  {step() === "ask" ? (row().app ? say(`结束整个 ${row().name}？`, `Quit all of ${row().name}?`) : say(`结束 ${row().name}？`, `End ${row().name}?`))
                    : step() === "wait" ? say("正在等待退出…", "Waiting for it to quit…")
                    : step() === "force" ? say("未退出，强制会丢失未保存的内容", "Still open. Forcing loses unsaved work.")
                    : row().name}
                </Text>
                <If when={step() === null}>
                  <If when={row().mine}>
                    <View class="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"><Small title={say("结束", "End")} label={endTitle(row())} onPress={() => { held.update((old) => old ?? rows()); props.ending.ask(row()); }} /></View>
                  </If>
                  <Text style={{ ...number, minWidth: 52, textAlign: "right", color: page().text }}>{props.by === "cpu" ? percent(row().cpu) : sizeText(row().memory, 1024)}</Text>
                </If>
                <If when={step() === "ask" || step() === "force"}>
                  <Small title={say("取消", "Cancel")} label={say("继续运行", "Keep running")} onPress={() => void done(props.ending.cancel)} />
                  <Small strong title={step() === "force" ? say("强制", "Force") : say("结束", "End")} label={step() === "force" ? say("强制结束", "Force quit") : say("确定结束", "Confirm")} onPress={() => void done(() => perform(props.ending.go))} />
                </If>
              </View>
            );
          }}
        </Each>
      </If>
    </View>
  );
}
/** 说的那个不在前三个里时，单独一行问。 */
function Asked(props: { name: string; ending: Endings }) {
  const step = () => props.ending.now()?.step;
  return (
    <View style={{ height: ROW, paddingHorizontal: 16, gap: 8, flexDirection: "row", alignItems: "center" }}>
      <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{step() === "wait" ? say("正在等待退出…", "Waiting for it to quit…") : step() === "force" ? say("未退出，强制会丢失未保存的内容", "Still open. Forcing loses unsaved work.") : say(`结束 ${props.name}？`, `End ${props.name}?`)}</Text>
      <If when={step() !== "wait"}>
        <Small title={say("取消", "Cancel")} label={say("继续运行", "Keep running")} onPress={props.ending.cancel} />
        <Small strong title={step() === "force" ? say("强制", "Force") : say("结束", "End")} label={step() === "force" ? say("强制结束", "Force quit") : say("确定结束", "Confirm")} onPress={() => void perform(props.ending.go)} />
      </If>
    </View>
  );
}
/** 一行里放得下的小按钮。`Act` 有 28 高，三个挤不进来。 */
function Small(props: { title: string; label: string; strong?: boolean; onPress: () => void }) {
  return (
    <View role="button" accessibilityLabel={props.label} onPress={props.onPress} hoverStyle={{ opacity: 0.8 }} style={{ height: 22, paddingHorizontal: 9, borderRadius: 11, justifyContent: "center", backgroundColor: props.strong ? accent() : fade(page().text, 0.12) }}>
      <Text style={{ fontSize: 12, fontWeight: 500, color: props.strong ? inkOn(accent()) : page().text }}>{props.title}</Text>
    </View>
  );
}
