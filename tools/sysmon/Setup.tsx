// 系统监控的设置：上面是一条真的菜单栏，放上什么马上看到；下面是提醒，一行一句话。
import { accent, Act, type BarPart, Choices, Desk, DeskBar, fade, menuBar, page, say, saveSetting, Segments, setting, SettingGroup, SettingRow, Sheet, Shortcuts, Symbol, Toggle } from "atlas-sdk";
import { type JSX, platform, Scroll, signal, Text, View } from "nsh";
import { type Item, itemOf, ITEMS, MOST, partOf, type Piece, readPieces, STANDARD, type Style, styleOf } from "./bar";
import { over } from "./history";
import { asking } from "./devices";
import { recording } from "./net";
import { quietText } from "./quiet";
import { latest, limits, live, readable, watch } from "./sampler";

const RED = "#E5484D";
const STYLES: Record<Style, () => string> = { meter: () => say("量条", "Bar"), text: () => say("数字", "Number"), graph: () => say("曲线", "Graph"), lines: () => say("两行", "Two lines") };
const nameOf = (piece: Piece) => (ITEMS[itemOf(piece)].styles.length > 1 ? say(`${ITEMS[itemOf(piece)].name()}，${STYLES[styleOf(piece)]()}`, `${ITEMS[itemOf(piece)].name()}, ${STYLES[styleOf(piece)]().toLowerCase()}`) : ITEMS[itemOf(piece)].name());

export function Setup() {
  watch("setup");
  return (
    <Desk>
      <DeskBar clear title={say("设置", "Settings")} />
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 6, paddingBottom: 30, gap: 26 }}>
          <Strip />
          <Rules />
          <Extras />
          <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
        </View>
      </Scroll>
    </Desk>
  );
}

function Strip() {
  const all = () => readPieces(setting("bar")).filter((piece) => readable(ITEMS[itemOf(piece)].slow));
  const save = (next: Piece[]) => void saveSetting("bar", next.join(" "));
  const chosen = signal<Piece | null>(null);
  const at = () => (chosen() === null ? -1 : all().indexOf(chosen()!));
  const toggle = (piece: Piece) => {
    if (all().includes(piece)) save(all().filter((one) => one !== piece));
    else if (all().length < MOST) save([...all(), piece]);
  };
  const move = (by: number) => {
    const next = [...all()];
    next.splice(at() + by, 0, ...next.splice(at(), 1));
    save(next);
  };
  const restyle = (style: Style) => {
    const next = `${itemOf(chosen()!)}.${style}` as Piece;
    save(all().map((one) => (one === chosen() ? next : one)));
    chosen.set(next);
  };
  const left = () => MOST - all().length;
  /** 这一样还能换成哪几种：已经放着的不列。 */
  const styles = () => ITEMS[itemOf(chosen()!)].styles.filter((style) => { const piece = `${itemOf(chosen()!)}.${style}` as Piece; return piece === chosen() || !all().includes(piece); });
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("菜单栏", "Menu bar")}</Text>
        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{left() ? say(`还可添加 ${left()} 项`, `Room for ${left()} more`) : say("已达上限，移除一项后才能添加", "Full. Remove one to add another.")}</Text>
        <If when={all().join(" ") !== STANDARD}><Act title={say("还原", "Reset")} onPress={() => { chosen.set(null); save(readPieces(STANDARD)); }} /></If>
      </View>
      <View style={{ height: 56, paddingHorizontal: 16, gap: 18, borderRadius: 14, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", overflow: "hidden", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.08)}` }}>
        <View role="group" accessibilityLabel={say("菜单栏预览", "Menu bar preview")} style={{ flexDirection: "row", alignItems: "center" }}>
          <Each of={all()}>
            {(piece) => (
              <View
                role="button" accessibilityLabel={nameOf(piece())} accessibilityState={{ pressed: chosen() === piece() }}
                onPress={() => chosen.set(chosen() === piece() ? null : piece())} hoverStyle={{ backgroundColor: fade(page().text, 0.08) }}
                style={{ height: 40, minWidth: 18, paddingHorizontal: 4, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: chosen() === piece() ? fade(accent(), 0.2) : "transparent" }}
              >
                <Drawn piece={piece()} scale={1.5} />
              </View>
            )}
          </Each>
          <If when={!all().length}><View style={{ height: 40, paddingHorizontal: 6, justifyContent: "center" }}><Symbol name="waveform.path.ecg" size={22} color={page().text} /></View></If>
        </View>
        <View accessibilityElementsHidden style={{ flexDirection: "row", alignItems: "center", gap: 16, opacity: 0.35 }}>
          <Symbol name="wifi" size={18} color={page().text} />
          <Symbol name="switch.2" size={18} color={page().text} />
          <Text style={{ fontSize: 18, fontVariant: ["tabular-nums"], color: page().text }}>9:41</Text>
        </View>
      </View>
      <View style={{ minHeight: 28, gap: 8, flexDirection: "row", alignItems: "center" }}>
        <If when={at() >= 0} else={<Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("点击上方的项目可更改样式或移动位置，点击下方的项目可添加或移除", "Click an item above to restyle or move it. Click one below to add or remove it.")}</Text>}>
          <Text style={{ fontSize: 13, color: page().text }}>{ITEMS[itemOf(chosen()!)].name()}</Text>
          <If when={styles().length > 1}><Segments label={say("样式", "Style")} value={styleOf(chosen()!)} options={styles().map((value) => ({ value, title: STYLES[value]() }))} onChange={restyle} /></If>
          <Act title={say("左移", "Move left")} symbol="chevron.left" disabled={at() === 0} onPress={() => move(-1)} />
          <Act title={say("右移", "Move right")} symbol="chevron.right" disabled={at() === all().length - 1} onPress={() => move(1)} />
          <Act title={say("移除", "Remove")} symbol="minus" onPress={() => { toggle(chosen()!); chosen.set(null); }} />
        </If>
      </View>
      <Sheet style={{ paddingHorizontal: 16, paddingVertical: 6, flexDirection: "row", flexWrap: "wrap", columnGap: 28 }}>
        <Each of={(Object.keys(ITEMS) as Item[]).filter((item) => readable(ITEMS[item].slow))}>
          {(item) => (
            <View style={{ flexBasis: 280, flexGrow: 1, height: 52, gap: 8, flexDirection: "row", alignItems: "center" }}>
              <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{ITEMS[item()].name()}</Text>
              <Each of={ITEMS[item()].styles}>
                {(style) => {
                  const piece = () => `${item()}.${style()}` as Piece;
                  const on = () => all().includes(piece());
                  return (
                    <View
                      role="button" accessibilityLabel={nameOf(piece())} accessibilityState={{ pressed: on() }} disabled={!on() && !left()} disabledStyle={{ opacity: 0.4 }}
                      onPress={() => { if (on() && chosen() === piece()) chosen.set(null); toggle(piece()); }} hoverStyle={{ backgroundColor: page().shore }}
                      style={{ height: 34, minWidth: 34, paddingHorizontal: 9, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: on() ? fade(accent(), 0.16) : page().selected, boxShadow: on() ? `0 0 0 2px ${accent()}` : "none" }}
                    >
                      <Drawn piece={piece()} scale={1.1} />
                    </View>
                  );
                }}
              </Each>
            </View>
          )}
        </Each>
      </Sheet>
      <If when={!menuBar.on()}>
        <View style={{ paddingLeft: 14, paddingRight: 8, paddingVertical: 8, gap: 10, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: fade(accent(), 0.12) }}>
          <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, color: page().text }}>{say("图标尚未显示在菜单栏里", "The icon isn’t in the menu bar yet")}</Text>
          <Act title={say("显示图标", "Show icon")} onPress={() => void menuBar.place(true)} />
        </View>
      </If>
      <SettingRow title={say("超出限值时，在图标旁显示应用名", "Name the app when a limit is passed")} note={say("例如 Aurora 134%，恢复正常后自动隐藏。需要先在下方打开处理器或内存提醒。", "For example Aurora 134%. It goes away when things calm down. Needs the CPU or memory alert below.")}>
        <Toggle bare label={say("超出限值时显示应用名", "Name the app over the limit")} value={setting("blame") === true} onChange={(next) => void saveSetting("blame", next)} />
      </SettingRow>
    </View>
  );
}

/** 照菜单栏里的尺寸画，数字是现在的。 */
function Drawn(props: { piece: Piece; scale: number }) {
  const part = () => partOf(props.piece, live(), limits());
  return <View accessibilityElementsHidden><If when={part()} else={<Text style={{ fontSize: 13, color: page().sub }}>–</Text>}>{(one) => <Part part={one()} scale={props.scale} />}</If></View>;
}
function Part(props: { part: BarPart; scale: number }): JSX.Element {
  const k = () => props.scale;
  const ink = () => (props.part.alert ? RED : page().text);
  const words = () => ("text" in props.part ? [props.part.text] : "lines" in props.part ? props.part.lines : null);
  const font = () => ({ fontSize: ("lines" in props.part ? 9 : 13) * k(), lineHeight: ("lines" in props.part ? 9.5 : 18) * k(), fontWeight: "lines" in props.part ? (500 as const) : (400 as const), fontVariant: ["tabular-nums" as const] });
  return (
    <View style={{ height: 19 * k(), justifyContent: "center" }}>
      <If when={words()}>
        {(lines) => (
          <View>
            <Text style={{ ...font(), height: 0, opacity: 0 }}>{props.part.wide ?? ""}</Text>
            <Each of={lines()} key="index">{(line) => <Text style={{ ...font(), textAlign: "right", color: ink() }}>{line()}</Text>}</Each>
          </View>
        )}
      </If>
      <If when={"graph" in props.part}>
        <View style={{ height: 14 * k(), flexDirection: "row", alignItems: "flex-end", gap: 0.5 * k() }}>
          <Each of={"graph" in props.part ? props.part.graph : []} key="index">{(v) => <View style={{ width: 1.5 * k(), height: Math.max(1, v() * 14) * k(), backgroundColor: ink() }} />}</Each>
        </View>
      </If>
      <If when={"meter" in props.part}>
        <View style={{ width: 6 * k(), height: 14 * k(), borderRadius: 1.5 * k(), overflow: "hidden", justifyContent: "flex-end", backgroundColor: fade(ink(), 0.3) }}>
          <View style={{ height: Math.max(1, ("meter" in props.part ? props.part.meter : 0) * 14) * k(), backgroundColor: ink() }} />
        </View>
      </If>
    </View>
  );
}

const minutesText = (n: number) => (n === 1 ? say("1 分钟", "1 minute") : say(`${n} 分钟`, `${n} minutes`));
/** 一行一句话的提醒。关着时数字还在，改了数字就是要它。 */
function Rules() {
  const now = () => { const s = latest(); return s && over(s, limits()); };
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("提醒条件", "Alert me when")}</Text>
        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{quietText() ? say(`${quietText()} 前不提醒`, `No alerts until ${quietText()}`) : say("提醒会注明应用。磁盘空间持续减少时，最多每六小时再次提醒。", "Alerts name the app. If the disk keeps filling up, you’re alerted again at most every six hours.")}</Text>
      </View>
      <Sheet style={{ paddingHorizontal: 16, paddingVertical: 3 }}>
        <Rule id="cpu" first={80} title={say("处理器持续高于", "CPU stays above")} name={say("处理器", "CPU")} options={[50, 60, 70, 80, 90, 95]} text={(n) => `${n}%`} minutes="minutes" red={now()?.cpu} />
        <Rule id="memory" title={say("内存严重不足", "Memory is critically low")} name={say("内存", "Memory")} minutes="memoryMinutes" red={now()?.memory} />
        <If when={readable("heat")}><Rule id="heat" first={95} title={say("处理器温度持续高于", "CPU temperature stays above")} name={say("温度", "Temperature")} options={[80, 85, 90, 95, 100, 105]} text={(n) => `${n}°`} minutes="heatMinutes" red={now()?.heat} /></If>
        <Rule id="deviceLow" needs="devices" first={20} title={say("蓝牙设备电量低于", "A Bluetooth device drops below")} name={say("设备电量", "Device battery")} options={[5, 10, 15, 20, 30]} text={(n) => `${n}%`} />
        <Rule id="free" first={20} title={say("磁盘剩余空间低于", "Free disk space drops below")} name={say("磁盘剩余", "Disk space")} options={[5, 10, 20, 50, 100]} text={(n) => `${n} GB`} red={now()?.free} />
        <If when={readable("battery")}><Rule id="batteryHeat" first={40} title={say("电池温度持续高于", "Battery temperature stays above")} name={say("电池温度", "Battery temperature")} options={[35, 38, 40, 42, 45]} text={(n) => `${n}°`} minutes="batteryMinutes" long={10} red={now()?.battery} /></If>
      </Sheet>
    </View>
  );
}
/** 平时不开的两样：一个要一直开着别的程序，一个要多给一项权限。 */
function Extras() {
  const day = () => Math.min(28, Math.max(1, Number(setting("day") ?? 1)));
  const row = (title: string, note: string, id: string, on: () => boolean, more?: JSX.Element) => (
    <View style={{ minHeight: 60, paddingVertical: 10, gap: 14, flexDirection: "row", alignItems: "center" }}>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ fontSize: 13, color: page().text }}>{title}</Text>
        <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{note}</Text>
        <If when={on()}>{more}</If>
      </View>
      <Toggle bare label={title} value={on()} onChange={(next) => void saveSetting(id, next)} />
    </View>
  );
  return (
    <View style={{ gap: 8 }}>
      <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("按需打开", "Turn on as needed")}</Text>
      <Sheet style={{ paddingHorizontal: 16, paddingVertical: 3 }}>
        <If when={platform.os !== "windows"}>{row(say("按应用记录网络用量", "Record network use by app"), say("需要持续运行系统自带的 nettop，约占一个核心的 0.5%。关闭后不再记录，已有记录会保留。", "Keeps the system’s nettop running, about 0.5% of one core. Turning it off stops recording but keeps what’s already there."), "usage", recording,
          <View style={{ marginTop: 4, gap: 8, flexDirection: "row", alignItems: "center" }}>
            <Text style={{ fontSize: 13, color: page().text }}>{say("每月从", "The month starts on day")}</Text>
            <Choices label={say("每月起始日", "Day the month starts")} value={String(day())} options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), title: say(`${i + 1} 号`, String(i + 1)) }))} onChange={(next) => void saveSetting("day", Number(next))} />
            <Text style={{ fontSize: 13, color: page().text }}>{say("起计算", "")}</Text>
          </View>)}</If>
        {row(say("显示蓝牙设备电量", "Show Bluetooth device batteries"), platform.os === "windows" ? say("每 10 分钟读取一次已连接的设备", "Checks connected devices every 10 minutes") : say("每 10 分钟读取一次已连接的设备。首次打开时，系统会请求蓝牙权限。", "Checks connected devices every 10 minutes. macOS asks for Bluetooth access the first time"), "devices", asking)}
      </Sheet>
    </View>
  );
}
interface RuleProps { id: string; title: string; name: string; /** 第一次打开时用多少；不写就只有开和关。 */ first?: number; options?: number[]; text?: (n: number) => string; minutes?: string; /** 没设过时要持续几分钟。 */ long?: number; red?: boolean; /** 要先打开哪个开关；打开这一行就一起打开。 */ needs?: string }
function Rule(props: RuleProps) {
  const value = () => setting<number | boolean | undefined>(props.id);
  const on = () => Boolean(value()) && (!props.needs || setting(props.needs) === true);
  /** 关掉以后还记得刚才的数。 */
  const last = signal(props.first ?? 0);
  const line = () => (typeof value() === "number" && value() ? (value() as number) : last());
  const turn = (next: boolean) => {
    if (props.first === undefined) return void saveSetting(props.id, next);
    last.set(line());
    if (next && props.needs) void saveSetting(props.needs, true);
    void saveSetting(props.id, next ? last() : 0);
  };
  const choose = (all: number[], now: number, text: (n: number) => string) => [...new Set([...all, now])].sort((a, b) => a - b).map((n) => ({ value: String(n), title: text(n) }));
  const word = (text: string) => <Text style={{ fontSize: 13, numberOfLines: 1, color: page().text }}>{text}</Text>;
  const long = () => Math.max(1, Number(setting(props.minutes ?? "") ?? props.long ?? 5));
  return (
    <View style={{ minHeight: 46, gap: 8, flexDirection: "row", alignItems: "center" }}>
      <View style={{ flex: 1, minHeight: 28, gap: 8, flexDirection: "row", flexWrap: "wrap", alignItems: "center", opacity: on() ? 1 : 0.62 }}>
        {word(props.title)}
        <If when={props.options}>{(options) => <Choices label={props.title} value={String(line())} options={choose(options(), line(), props.text!)} onChange={(next) => { last.set(Number(next)); void saveSetting(props.id, Number(next)); }} />}</If>
        <If when={props.minutes}>
          {(id) => <>{word(say("持续", "for"))}<Choices label={say(`${props.name}持续时间`, `${props.name}: duration`)} value={String(long())} options={choose([1, 2, 5, 10, 15, 30], long(), minutesText)} onChange={(next) => void saveSetting(id(), Number(next))} /></>}
        </If>
        <If when={props.red}><Text style={{ fontSize: 12, fontWeight: 600, color: RED }}>{say("目前已超出限值", "Over the limit now")}</Text></If>
      </View>
      <Toggle bare label={say(`${props.name}提醒`, `${props.name} alert`)} value={on()} onChange={turn} />
    </View>
  );
}
