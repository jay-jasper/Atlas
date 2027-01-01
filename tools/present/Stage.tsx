// 演示自己的窗口：左边画着台下看到的屏幕，选了什么就照着变；右边一张表，每样现在开不开、演示时要不要一起开。
import { accent, Act, Desk, DeskBar, fade, inkOn, page, perform, say, saveSetting, Segments, setting, Shortcuts, Symbol, system, Toggle } from "atlas-sdk";
import { Canvas, type JSX, resource, Scroll, type ScrollRef, signal, Text, View } from "nsh";
import { type Aid, canFocus, draw, flip, isOn, nameOf, pen, presenting, toggle, WITH } from "./aids";

/** 光圈的颜色，和 `app/senses/Glowing.swift` 里的一样。 */
const COLORS = [{ id: "yellow", hex: "#FFCC00", name: () => say("黄色", "Yellow") }, { id: "red", hex: "#FF3B30", name: () => say("红色", "Red") }, { id: "blue", hex: "#0A84FF", name: () => say("蓝色", "Blue") }, { id: "white", hex: "#FFFFFF", name: () => say("白色", "White") }];
const SYSTEM = [
  { id: "awake", symbol: "sun.max", first: true, name: () => say("屏幕保持常亮", "Keep the screen on") },
  { id: "icons", symbol: "folder", first: true, name: () => say("隐藏桌面图标", "Hide desktop icons") },
  // Windows 不让程序开关勿扰
  ...(canFocus ? [{ id: "focus", symbol: "moon", first: false, name: () => say("打开勿扰", "Turn on Do Not Disturb") }] : []),
];
const SHOWN: { id: Aid; symbol: string; note: () => string }[] = [
  { id: "keys", symbol: "keyboard", note: () => say("输入密码时不显示", "Hidden while you type a password") },
  { id: "halo", symbol: "cursorarrow.rays", note: () => say("光标周围显示一圈光", "A ring around the pointer") },
  { id: "spot", symbol: "light.max", note: () => say("压暗光标以外的区域", "Dims everything else") },
];
const PENS = [
  { id: "draw", symbol: "pencil.tip", name: () => say("在屏幕上绘制", "Draw on the screen"), note: () => say("画笔、箭头和文字，按 ? 查看快捷键", "Pen, arrows and text. Press ? for shortcuts.") },
  { id: "zoom", symbol: "plus.magnifyingglass", name: () => say("冻结屏幕并放大", "Freeze the screen and zoom in"), note: () => say("滚动即可缩放，也能在上面绘制", "Scroll to zoom, and draw on top") },
] as const;
const chosen = (id: string, first = false) => (setting<boolean | undefined>(id) ?? first) === true;

export function Stage(props: { id?: string }) {
  // 改谁的样子，画里就先把谁画出来
  const peek = signal<Aid[]>([]);
  const look = (aid: Aid, id: string, value: unknown) => { peek.set([aid]); void saveSetting(id, value); };
  return (
    <Desk>
      <DeskBar clear title={say("演示", "Presenting")} note={presenting() ? say("正在演示，结束后全部恢复原样", "Presenting. Everything goes back when you end.") : ""}>
        <Act strong title={presenting() ? say("结束演示模式", "End presentation mode") : say("开始演示模式", "Start presentation mode")} symbol={presenting() ? "stop.fill" : "play.fill"} onPress={() => perform(toggle)} />
      </DeskBar>
      <Scroll ref={(scroll: ScrollRef) => { if (props.id === "shortcuts") setTimeout(() => scroll.scrollToEnd({ animated: false }), 50); }} style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 4, paddingBottom: 28, gap: 26 }}>
          <View style={{ gap: 28, flexDirection: "row", alignItems: "flex-start" }}>
            <View style={{ flex: 1, gap: 18 }}>
              <Audience peek={peek()} />
              <View style={{ gap: 24, flexDirection: "row", alignItems: "flex-start" }}>
                <View style={{ flex: 1, gap: 10, alignItems: "flex-start" }}>
                  <Head>{nameOf("keys")}</Head>
                  <Segments label={say("显示内容", "What to show")} value={String(setting("which") ?? "combo")} options={[{ value: "combo", title: say("仅快捷键", "Shortcuts") }, { value: "all", title: say("所有输入", "Everything") }]} onChange={(next) => look("keys", "which", next)} />
                  <Segments label={say("位置", "Position")} value={String(setting("place") ?? "bottom")} options={[{ value: "bottom", title: say("屏幕底部", "Bottom") }, { value: "top", title: say("屏幕顶部", "Top") }]} onChange={(next) => look("keys", "place", next)} />
                </View>
                <View style={{ flex: 1, gap: 10, alignItems: "flex-start" }}>
                  <Head>{say("光标", "Pointer")}</Head>
                  <View style={{ gap: 10, flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
                    <Swatches change={(next) => look("halo", "color", next)} />
                    <Segments label={say("大小", "Size")} value={String(setting("size") ?? "24")} options={[{ value: "16", title: say("小", "S") }, { value: "24", title: say("中", "M") }, { value: "36", title: say("大", "L") }]} onChange={(next) => look("halo", "size", next)} />
                  </View>
                  <View style={{ minHeight: 28, gap: 12, flexDirection: "row", alignItems: "center" }}>
                    <Text style={{ fontSize: 13, color: page().text }}>{say("点击时显示扩散的圆圈", "Show a ripple on click")}</Text>
                    <Toggle bare label={say("点击时显示扩散的圆圈", "Show a ripple on click")} value={chosen("ripple", true)} onChange={(next) => look("halo", "ripple", next)} />
                  </View>
                </View>
              </View>
            </View>
            <Table />
          </View>
          <View style={{ gap: 4 }}>
            <Head>{say("快捷键，演示时无需切换窗口", "Shortcuts, so you never leave your slides")}</Head>
            <View style={{ gap: 28, flexDirection: "row" }}>
              <View style={{ flex: 1 }}><Shortcuts only={["toggle", "keys", "halo"]} /></View>
              <View style={{ flex: 1 }}><Shortcuts only={["spot", "draw", "zoom"]} /></View>
            </View>
          </View>
        </View>
      </Scroll>
    </Desk>
  );
}
const Head = (props: { children: string }) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.children}</Text>;

function Swatches(props: { change: (id: string) => void }) {
  return (
    <View role="radiogroup" accessibilityLabel={say("光标高亮的颜色", "Pointer highlight color")} style={{ gap: 7, flexDirection: "row" }}>
      <Each of={COLORS} key={(c) => c.id}>
        {(color) => {
          const on = () => String(setting("color") ?? "yellow") === color().id;
          return <View role="radio" accessibilityLabel={color().name()} accessibilityState={{ checked: on() }} onPress={() => props.change(color().id)} style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: color().hex, boxShadow: on() ? `0 0 0 2px ${page().panel}, 0 0 0 4px ${accent()}` : `0 0 0 1px ${fade(page().text, 0.25)}` }} />;
        }}
      </Each>
    </View>
  );
}

const [NOW, WHEN] = [70, 62];
function Line(props: { symbol: string; title: string; note?: string; now?: JSX.Element; when?: JSX.Element }) {
  return (
    <View style={{ minHeight: 46, paddingVertical: 6, flexDirection: "row", alignItems: "center" }}>
      <View style={{ width: 30 }}><Symbol name={props.symbol} size={15} color={accent()} /></View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 13, color: page().text }}>{props.title}</Text>
        <If when={props.note}>{(note) => <Text style={{ fontSize: 11, lineHeight: 15, color: page().sub }}>{note()}</Text>}</If>
      </View>
      <View style={{ width: NOW, alignItems: "center" }}>{props.now}</View>
      <View style={{ width: WHEN, alignItems: "center" }}>{props.when}</View>
    </View>
  );
}
/** 演示时要不要。 */
function Tick(props: { id: string; title: string; on: boolean }) {
  return (
    <View role="checkbox" accessibilityLabel={say(`演示时${props.title}`, `${props.title}, in presentation mode`)} accessibilityState={{ checked: props.on }} onPress={() => void saveSetting(props.id, !props.on)} style={{ width: 34, height: 34, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: 20, height: 20, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: props.on ? accent() : page().land, boxShadow: props.on ? "none" : `0 0 0 1px ${fade(page().text, 0.35)}` }}>
        <If when={props.on}><Symbol name="checkmark" size={11} color={inkOn(accent())} /></If>
      </View>
    </View>
  );
}
const Rule = () => <View style={{ height: 1, marginVertical: 5, backgroundColor: fade(page().text, 0.1) }} />;
function Table() {
  const column = (width: number, text: string) => <Text style={{ width, fontSize: 12, textAlign: "center", color: page().sub }}>{text}</Text>;
  return (
    <View style={{ width: 388, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 16, backgroundColor: page().water }}>
      <View style={{ height: 26, flexDirection: "row", alignItems: "center" }}><View style={{ flex: 1 }} />{column(NOW, say("现在", "Now"))}{column(WHEN, say("演示时", "Presenting"))}</View>
      <Each of={SHOWN} key={(one) => one.id}>
        {(one) => <Line symbol={one().symbol} title={nameOf(one().id)} note={one().note()} now={<Toggle bare label={nameOf(one().id)} value={isOn(one().id)} onChange={() => void perform(() => flip(one().id))} />} when={<Tick id={WITH[one().id]} title={nameOf(one().id)} on={chosen(WITH[one().id])} />} />}
      </Each>
      <Each of={[...PENS]} key={(one) => one.id}>
        {(one) => <Line symbol={one().symbol} title={one().name()} note={one().note()} now={<Act title={pen() === one().id ? say("关闭", "Close") : say("打开", "Open")} onPress={() => perform(() => draw(one().id))} />} />}
      </Each>
      <Rule />
      <Each of={SYSTEM} key={(one) => one.id}>{(one) => <Line symbol={one().symbol} title={one().name()} when={<Tick id={one().id} title={one().name()} on={chosen(one().id, one().first)} />} />}</Each>
      <If when={canFocus && chosen("focus")}><Focus /></If>
      <Text style={{ paddingTop: 6, paddingBottom: 4, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("以上几项仅在演示模式中生效，结束后恢复原样", "These only apply in presentation mode and go back when you end it")}</Text>
    </View>
  );
}
/** 勿扰要借快捷指令。选了它才去查有没有设好。 */
function Focus() {
  const round = signal(0);
  const have = resource(() => round(), () => system.stageReady().catch(() => ({ on: false, off: false })));
  const line = () => ({ fontSize: 12, lineHeight: 18, color: page().text }) as const;
  const found = (yes: boolean) => (yes ? say("已找到", "Found.") : say("尚未找到", "Not found yet."));
  return (
    <If when={have() && !(have()!.on && have()!.off)}>
      <View style={{ marginVertical: 6, padding: 12, gap: 8, borderRadius: 11, backgroundColor: page().panel }}>
        <Text style={line()}>{say("macOS 不允许应用直接开关勿扰，需要通过“快捷指令”实现，只需设置一次。", "macOS doesn’t let apps turn Do Not Disturb on or off directly, so this goes through Shortcuts. You only set it up once.")}</Text>
        <Text style={line()}>{say(`1. 新建一个快捷指令，添加“设定专注模式”，选择“打开勿扰模式”，命名为“Atlas 勿扰开”。${found(have()?.on === true)}`, `1. Create a shortcut with “Set Focus”, choose “Turn Do Not Disturb On”, and name it “Atlas Focus On”. ${found(have()?.on === true)}`)}</Text>
        <Text style={line()}>{say(`2. 再新建一个，选择“关闭勿扰模式”，命名为“Atlas 勿扰关”。${found(have()?.off === true)}`, `2. Create another that turns it off, and name it “Atlas Focus Off”. ${found(have()?.off === true)}`)}</Text>
        <View style={{ gap: 8, flexDirection: "row" }}>
          <Act title={say("打开快捷指令", "Open Shortcuts")} onPress={() => perform(() => system.guide("shortcut"))} />
          <Act title={say("重新检查", "Check again")} onPress={() => round.update((n) => n + 1)} />
        </View>
      </View>
    </If>
  );
}

/** 台下看到的屏幕。选了演示时打开的、现在开着的、刚改过样子的，都画出来。 */
function Audience(props: { peek: Aid[] }) {
  const shows = (aid: Aid) => isOn(aid) || chosen(WITH[aid]) || props.peek.includes(aid);
  const bar = (width: number, height: number, color: string) => <View style={{ width, height, borderRadius: height / 2, backgroundColor: color }} />;
  return (
    <View accessible accessibilityLabel={say("演示时观众看到的画面", "What your audience sees")} style={{ width: "100%", aspectRatio: 1.6, padding: 7, borderRadius: 18, backgroundColor: "#0B0B0D" }}>
      <View style={{ flex: 1, borderRadius: 11, overflow: "hidden", backgroundColor: page().water }}>
        <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: fade(accent(), 0.26) }} />
        <View style={{ height: 20, paddingHorizontal: 10, gap: 8, flexDirection: "row", alignItems: "center", backgroundColor: fade(page().panel, 0.66) }}>
          <Each of={[14, 22, 18]} key="index">{(w) => bar(w(), 4, fade(page().text, 0.4))}</Each>
          <View style={{ flex: 1 }} />
          <If when={chosen("awake", true)}><Symbol name="sun.max.fill" size={10} color={page().text} /></If>
          <If when={canFocus && chosen("focus")}><Symbol name="moon.fill" size={10} color={page().text} /></If>
          {bar(24, 4, fade(page().text, 0.4))}
        </View>
        <View style={{ position: "absolute", left: "9%", top: "19%", width: "68%", height: "62%", padding: "4%", gap: 10, borderRadius: 9, backgroundColor: page().panel, boxShadow: "0 8px 26px rgba(0, 0, 0, 0.22)" }}>
          <Text style={{ fontSize: 17, fontWeight: 700, numberOfLines: 1, color: page().text }}>{say("今年的成果", "What we achieved this year")}</Text>
          {bar(120, 5, fade(page().text, 0.22))}
          <View style={{ flex: 1, gap: 10, flexDirection: "row", alignItems: "flex-end" }}>
            <Each of={["34%", "48%", "42%", "66%", "92%"] as const} key="index">{(height, i) => <View style={{ flex: 1, height: height(), borderRadius: 5, backgroundColor: i() === 4 ? accent() : fade(page().text, 0.16) }} />}</Each>
          </View>
        </View>
        <If when={!chosen("icons", true)}>
          <View style={{ position: "absolute", right: 16, top: 34, gap: 14 }}>
            <Each of={[26, 32, 22]} key="index">{(w) => <View style={{ alignItems: "center", gap: 4 }}><Symbol name="folder.fill" size={24} color={page().text} />{bar(w(), 4, fade(page().text, 0.5))}</View>}</Each>
          </View>
        </If>
        <Canvas
          style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, pointerEvents: "none" }}
          draw={(cx, { width, height }) => {
            const [x, y, r] = [width * 0.655, height * 0.44, Number(setting("size") ?? 24) * 0.8];
            if (shows("spot")) {
              cx.fillStyle = "rgba(0, 0, 0, 0.55)";
              cx.beginPath(); cx.rect(0, 0, width, height); cx.arc(x, y, r * 3.2, 0, Math.PI * 2); cx.fill("evenodd");
            }
            if (shows("halo")) {
              const hex = COLORS.find((c) => c.id === setting("color"))?.hex ?? COLORS[0]!.hex;
              cx.fillStyle = fade(hex, 0.45);
              cx.beginPath(); cx.arc(x, y, r, 0, Math.PI * 2); cx.fill();
              if (chosen("ripple", true)) { cx.strokeStyle = fade(hex, 0.8); cx.lineWidth = 2; cx.beginPath(); cx.arc(x, y, r * 1.45, 0, Math.PI * 2); cx.stroke(); }
            }
            cx.beginPath();
            [[0, 0], [0, 17], [4, 13.5], [7, 19.5], [9.8, 18.2], [6.9, 12.4], [12, 12]].forEach(([dx, dy], i) => (i ? cx.lineTo(x + dx!, y + dy!) : cx.moveTo(x, y)));
            cx.closePath();
            cx.fillStyle = "#111111"; cx.fill();
            cx.strokeStyle = "#FFFFFF"; cx.lineWidth = 1.2; cx.stroke();
          }}
        />
        <If when={shows("keys")}>
          <View style={{ position: "absolute", left: 0, right: 0, alignItems: "center", ...(setting("place") === "top" ? { top: 30 } : { bottom: 12 }) }}>
            <View style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: 10, backgroundColor: "rgba(28, 28, 32, 0.9)" }}><Text style={{ fontSize: 17, fontWeight: 500, color: "#FFFFFF" }}>{setting("which") === "all" ? say("大家好", "hello") : "⇧⌘P"}</Text></View>
          </View>
        </If>
      </View>
    </View>
  );
}
