// 监控台的“电源”：电池现在怎样、老了多少，整机用多少电，下面是蓝牙设备。没有电池的电脑没有电池那几块。
import { accent, Act, db, fade, Nothing, page, perform, say, saveSetting, Sheet, Symbol, system, toast } from "atlas-sdk";
import { keymap, platform, resource, Scroll, type ScrollRef, Text, View } from "nsh";
import { Spark } from "../shared/Spark";
import { percent, state } from "./bar";
import { ago as since, Big, Pair, Plot, text, Tile, type Time } from "./Desk";
import { ago, ask, asking, devices, forget, least, levels, loading, missing, old, type Seen } from "./devices";
import type { Battery, Timed } from "./history";
import { readable } from "./sampler";

const watts = (n: number) => `${n < 0.05 ? 0 : n < 9.95 ? n.toFixed(1) : Math.round(n)} W`;
const settings = () => perform(() => system.openPage(platform.os === "windows" ? "powersleep" : "com.apple.Battery-Settings.extension"));

/** `below` 是一打开就看下面的蓝牙设备。 */
export function Power(props: { time: Time; now: Timed; below: boolean }) {
  const { day, then, line, plot } = props.time;
  /** 这几样没有一天的记录。 */
  const short = () => (day() ? say("最近 15 分钟", "Last 15 minutes") : "");
  const watt = () => then(true)?.power;
  const heat = () => then(true)?.heat;
  keymap.bind("mod+r", () => void (asking() && ask()), { when: "always", scope: "window" });
  let scroll: ScrollRef | undefined;
  if (props.below) setTimeout(() => scroll?.scrollToEnd({ animated: false }), 60);
  return (
    <Scroll ref={(node) => (scroll = node)} style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 20, paddingBottom: 24, gap: 14 }}>
        <If when={props.now.battery}>{(b) => <Pack of={b()} time={props.time} />}</If>
        <If when={readable("power") || readable("heat") || props.now.battery}>
          <View style={{ flexDirection: "row", gap: 14 }}>
            <If when={readable("power")}>
              <Tile title={say("整机功率", "Power")} aside={short()}>
                <Big>{text(watt(), watts)}</Big>
                <Plot {...plot(true)} least={10} label={say("整机功率的走势", "Power over time")} value={text(watt(), watts)} format={watts} lines={[{ points: line((s) => s.power) }]} />
              </Tile>
            </If>
            <If when={readable("heat")}>
              <Tile title={say("处理器温度", "CPU temperature")} aside={short()}>
                <Big>{text(heat(), (n) => `${Math.round(n)}°`)}</Big>
                <Plot {...plot(true)} label={say("处理器温度的走势", "CPU temperature over time")} value={text(heat(), (n) => `${Math.round(n)}°`)} most={110} top="110°" lines={[{ points: line((s) => s.heat) }]} />
              </Tile>
            </If>
            <If when={props.now.battery?.full}><Capacity of={props.now.battery!} /></If>
          </View>
        </If>
        <Devices />
      </View>
    </Scroll>
  );
}

/** 电池：左边画成一块电池，中间是充进来和用掉的，右边是老了多少。 */
function Pack(props: { of: Battery; time: Time }) {
  const { range, day, then, line, plot } = props.time;
  // 百分比和状态要问系统自己，慢，打开这一页时问一次
  const own = resource(() => system.batteryHealth().catch(() => ({}) as Awaited<ReturnType<typeof system.batteryHealth>>));
  const b = () => props.of;
  const flow = () => then(true)?.battery?.watts;
  const [into, out] = [() => text(flow(), (n) => watts(Math.max(0, n))), () => text(flow(), (n) => watts(Math.max(0, -n)))];
  keymap.bind("mod+enter", settings, { when: "always", scope: "window" });
  const rows = (): [string, string][] => [
    [say("状态", "Condition"), own() ? (({ normal: say("正常", "Normal"), service: say("建议维修", "Service recommended") } as Record<string, string>)[own()!.state ?? ""] ?? own()!.state ?? say("无法获取", "Unavailable")) : "…"],
    [say("循环次数", "Cycles"), b().most ? say(`${b().cycles} 次，设计寿命 ${b().most} 次`, `${b().cycles} of ${b().most}`) : String(b().cycles)],
    ...(b().heat ? [[say("电池温度", "Battery temperature"), `${b().heat!.toFixed(1)}°`] as [string, string]] : []),
    [say("充电器", "Adapter"), b().adapter ? `${b().adapter} W` : b().plugged ? say("已连接", "Connected") : say("未连接", "Not connected")],
  ];
  return (
    <View style={{ flexDirection: "row", gap: 14 }}>
      <Sheet style={{ flex: 1, height: 232, padding: 18, gap: 24, flexDirection: "row" }}>
        <View style={{ width: 168, gap: 12, justifyContent: "center" }}>
          <Shape level={b().level ?? 0} charging={b().charging} />
          <View style={{ gap: 3 }}>
            <Text style={{ fontSize: 34, lineHeight: 40, fontWeight: 700, fontVariant: ["tabular-nums"], color: page().text }}>{text(b().level, percent)}</Text>
            <Text style={{ fontSize: 13, lineHeight: 18, numberOfLines: 2, color: page().sub }}>{state(b())}</Text>
          </View>
        </View>
        <View style={{ flex: 1, gap: 10 }}>
          <Pair one={[say("充入", "Charging"), into()]} two={[say("消耗", "Draining"), out()]} />
          <Plot
            {...plot(true)} least={10} label={say("电池充放电的走势", "Battery charge and drain over time")} format={watts} value={say(`充入 ${into()}，消耗 ${out()}`, `Charging ${into()}, draining ${out()}`)}
            lines={[{ points: line((s) => (s.battery ? Math.max(0, s.battery.watts) : null)) }, { points: line((s) => (s.battery ? Math.max(0, -s.battery.watts) : null)) }]}
          />
          <View style={{ marginTop: -4, flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ fontSize: 11, color: page().sub }}>{since(day() ? "15" : range())}</Text>
            <Text style={{ fontSize: 11, color: page().sub }}>{say("现在", "Now")}</Text>
          </View>
        </View>
      </Sheet>
      <Sheet style={{ width: 284, height: 232, padding: 18, gap: 8 }}>
        <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("电池健康", "Battery health")}</Text>
        <View style={{ marginBottom: 2, flexDirection: "row", alignItems: "baseline", gap: 8 }}>
          <Text style={{ fontSize: 26, lineHeight: 32, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{own() ? text(own()!.percent, percent) : "…"}</Text>
          <Text style={{ fontSize: 12, color: page().sub }}>{say("最大容量", "maximum capacity")}</Text>
        </View>
        <Each of={rows()} key={(row) => row[0]}>
          {(row) => (
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{row()[0]}</Text>
              <Text style={{ fontSize: 12, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().text }}>{row()[1]}</Text>
            </View>
          )}
        </Each>
        <View style={{ flex: 1 }} />
        <View style={{ alignItems: "flex-start" }}><Act title={say("系统的电池设置", "Battery settings")} symbol="arrow.up.forward" onPress={settings} /></View>
      </Sheet>
    </View>
  );
}
function Shape(props: { level: number; charging: boolean }) {
  return (
    <View accessibilityElementsHidden style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
      <View style={{ width: 128, height: 58, padding: 5, borderWidth: 2, borderColor: fade(page().text, 0.35), borderRadius: 15 }}>
        <View style={{ height: 44, width: `${Math.max(4, Math.min(100, props.level))}%`, borderRadius: 9, backgroundColor: accent() }} />
        <If when={props.charging}><View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}><Symbol name="bolt.fill" size={24} color={page().text} /></View></If>
      </View>
      <View style={{ width: 5, height: 20, borderRadius: 2.5, backgroundColor: fade(page().text, 0.35) }} />
    </View>
  );
}
/** 满电能装多少，每天一点。 */
function Capacity(props: { of: Battery }) {
  const days = resource(() => db.query<{ day: string; full: number }>("SELECT day, full FROM days ORDER BY day DESC LIMIT 730"));
  const all = () => days() ?? [];
  return (
    <Tile title={say("满电容量", "Full charge")} aside={props.of.first ? say(`全新时 ${props.of.first} mAh`, `${props.of.first} mAh when new`) : ""}>
      <Big>{`${props.of.full} mAh`}</Big>
      <If when={all().length > 1} else={<Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{say("每天记录一次，几天后会显示曲线", "Recorded once a day. A chart appears after a few days.")}</Text>}>
        <Spark height={62} color={accent()} values={[...all()].reverse().map((d) => d.full)} most={(props.of.first ?? 0) * 1.05 || undefined} label={say("满电容量的变化", "Full charge over time")} />
        <Text style={{ fontSize: 11, color: page().sub }}>{say(`自 ${all().at(-1)!.day} 起记录`, `Since ${all().at(-1)!.day}`)}</Text>
      </If>
      <Text style={{ fontSize: 11, lineHeight: 16, numberOfLines: 2, color: page().sub }}>{say("将充电上限设为 80%，可以减缓电池老化", "Setting the charge limit to 80% slows battery aging")}</Text>
    </Tile>
  );
}

/** Windows 不问能不能用蓝牙。 */
const asks = (zh: string, en: string) => (platform.os === "windows" ? "" : zh || en);
function Devices() {
  return (
    <Sheet>
      <If when={asking()} else={
        <Nothing symbol="headphones" title={say("耳机、鼠标和键盘的剩余电量", "Battery levels for headphones, mice and keyboards")} note={say(`打开后，每 10 分钟读取一次已连接蓝牙设备的电量，电量低时提醒。${asks("首次打开时，系统会请求蓝牙权限。", "")}`, `Once on, it checks your connected Bluetooth devices every 10 minutes and alerts you when one is low.${asks("", " macOS asks for Bluetooth access the first time.")}`)}>
          <Act strong title={say("显示设备电量", "Show device batteries")} onPress={() => perform(() => saveSetting("devices", true))} />
        </Nothing>
      }>
        <View style={{ height: 52, paddingLeft: 16, paddingRight: 12, gap: 10, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderColor: page().shore }}>
          <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("蓝牙设备", "Bluetooth devices")}</Text>
          <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{missing() ? say(`本次未能读取：${missing()}`, `Couldn’t read this time: ${missing()}`) : loading() ? say("正在读取设备电量…", "Checking your devices…") : say("无法读取通过无线接收器连接的罗技设备", "Logitech devices on a USB receiver can’t be read")}</Text>
          <Act title={say("刷新", "Refresh")} symbol="arrow.clockwise" disabled={loading()} onPress={() => void ask()} />
        </View>
        <If when={devices().length} else={<Text style={{ padding: 24, fontSize: 13, textAlign: "center", color: page().sub }}>{loading() ? say("正在读取…", "Checking…") : say("没有已连接的蓝牙设备提供电量信息", "No connected Bluetooth device reports its battery level")}</Text>}>
          <View role="list" style={{ paddingVertical: 6 }}><Each of={devices()} key={(d) => d.name}>{(d) => <Line of={d()} />}</Each></View>
        </If>
      </If>
    </Sheet>
  );
}
function Line(props: { of: Seen }) {
  const d = () => props.of;
  const stale = () => old(d());
  return (
    <View class="group" hoverStyle={{ backgroundColor: page().selected }} style={{ height: 40, paddingLeft: 16, paddingRight: 12, gap: 12, flexDirection: "row", alignItems: "center" }}>
      <Text style={{ flexShrink: 1, fontSize: 13, numberOfLines: 1, color: stale() ? page().sub : page().text }}>{d().name}</Text>
      <Text style={{ flexShrink: 0, fontSize: 12, color: page().sub }}>{stale() ? say(`${ago(d().at)}的`, ago(d().at)) : d().charging ? say("充电中", "Charging") : ""}</Text>
      <View style={{ flex: 1 }} />
      <View class="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"><Act title={say("移除", "Remove")} onPress={() => perform(async () => { await forget(d().name); toast(say("再次连接时会重新显示", "It reappears the next time it connects")); })} /></View>
      <View style={{ width: 70, height: 5, borderRadius: 2.5, overflow: "hidden", backgroundColor: fade(page().text, 0.08) }}>
        <View style={{ height: 5, width: `${least(d())}%`, borderRadius: 2.5, backgroundColor: stale() ? fade(page().text, 0.3) : accent() }} />
      </View>
      <Text style={{ width: 190, fontSize: 13, textAlign: "right", numberOfLines: 1, fontVariant: ["tabular-nums"], color: stale() ? page().sub : page().text }}>{levels(d())}</Text>
    </View>
  );
}
