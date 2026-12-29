// 鼠标自己的窗口：左边画着一只鼠标，每个键做什么就写在线的另一头；右边画着滚三格会怎么走。
import { accent, AppsSetting, Desk as Frame, DeskBar, fade, page, program, say, saveSetting, Segments, setting, SettingRow, Shortcuts, Toggle, Choices } from "atlas-sdk";
import { Canvas, type JSX, resource, Scroll, signal, Text, View } from "nsh";
import { saved } from "../shared/saved";

/** 每只鼠标的方向，按它的编号。没写的和系统一样。 */
export const natural = saved<Record<string, boolean>>("natural", {});
const ACTIONS = () => [
  { value: "none", title: say("不管它", "Leave alone") }, { value: "back", title: say("后退", "Back") }, { value: "forward", title: say("前进", "Forward") },
  { value: "drag", title: say("按住拖动切换桌面", "Drag to switch desktops") }, { value: "windows", title: say("看所有窗口", "Show all windows") },
  { value: "app", title: say("看这个应用的窗口", "Show this app’s windows") }, { value: "left", title: say("左边的桌面", "Desktop to the left") }, { value: "right", title: say("右边的桌面", "Desktop to the right") },
  { value: "copy", title: say("复制", "Copy") }, { value: "paste", title: say("粘贴", "Paste") }, { value: "close", title: say("关闭标签或窗口", "Close tab or window") },
];
/** `at` 是这个键在画里的高度，线和下拉菜单都对着它。 */
const BUTTONS = [
  { id: "middle", at: 58, name: () => say("中键", "Middle button") },
  { id: "front", at: 124, name: () => say("侧键，靠前的", "Side button, front") },
  { id: "rear", at: 190, name: () => say("侧键，靠后的", "Side button, rear") },
] as const;
const does = (id: string) => String(setting(id) ?? "none");

export function Desk() {
  const mice = resource(() => program.json<{ key: string; name: string }[]>("mouse", ["mice"], { seconds: 10 }).catch(() => []));
  const names = () => (mice() ?? []).map((m) => m.name);
  const [on, wheel, smooth] = [() => setting("on") === true, () => setting("wheel") === true, () => setting("smooth") !== false];
  return (
    <Frame>
      <DeskBar clear title={say("鼠标", "Mouse")} note={names().length ? say(`接着 ${names().join("、")}`, `Connected: ${names().join(", ")}`) : mice() ? say("现在没有接普通鼠标。触控板和妙控鼠标不受影响", "No ordinary mouse connected. Trackpads and Magic Mouse aren’t affected") : ""} />
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 4, paddingBottom: 28, gap: 28, flexDirection: "row", alignItems: "stretch" }}>
          <Half title={say("按键和指针", "Buttons and pointer")} label={say("鼠标增强", "Mouse buttons")} id="on" command="toggle" on={on()} picture={<Mouse lit={on()} />}>
            <If when={BUTTONS.some(({ id }) => does(id) === "drag")}>
              <Text style={{ paddingVertical: 8, fontSize: 12, lineHeight: 18, color: page().sub }}>{say("按住那个键往左推，右边的桌面过来；往右推，左边的过来；往上看所有窗口，往下看这个应用的窗口。只点一下也是看所有窗口", "Hold the button and push left for the desktop on the right, or right for the one on the left. Push up to see all windows, down for just this app’s. A single click shows all windows")}</Text>
            </If>
            <SettingRow title={say("关掉指针加速度", "Turn off pointer acceleration")} note={say("手移多远，指针就移多远。关掉鼠标增强就改回来", "The pointer moves exactly as far as your hand. Turn mouse buttons off and it goes back")}>
              <Toggle bare label={say("关掉指针加速度", "Turn off pointer acceleration")} value={setting("linear") === true} onChange={(next) => void saveSetting("linear", next)} />
            </SettingRow>
            <Skip id="skip" label={say("在这些应用里不管按键", "Leave buttons alone in these apps")} />
          </Half>
          <View style={{ width: 1, backgroundColor: fade(page().text, 0.1) }} />
          <Half title={say("滚轮", "Wheel")} label={say("平滑滚动", "Smooth scrolling")} id="wheel" command="scroll" on={wheel()} picture={<Glide smooth={smooth()} speed={Number(setting("speed") ?? 60)} />}>
            <SettingRow title={say("滚得顺滑", "Scroll smoothly")} note={say("关掉就只管方向", "When off, only the direction below applies")}>
              <Toggle bare label={say("滚得顺滑", "Scroll smoothly")} value={smooth()} onChange={(next) => void saveSetting("smooth", next)} />
            </SettingRow>
            <If when={smooth()}>
              <SettingRow title={say("滚一格走多远", "Distance per notch")}>
                <Segments label={say("滚一格走多远", "Distance per notch")} value={String(setting("speed") ?? "60")} options={[{ value: "35", title: say("近", "Short") }, { value: "60", title: say("中", "Medium") }, { value: "100", title: say("远", "Long") }]} onChange={(next) => void saveSetting("speed", next)} />
              </SettingRow>
            </If>
            <Each of={mice() ?? []} key={(m) => m.key}>{(mouse) => <Direction id={mouse().key} name={mouse().name} />}</Each>
            <If when={mice()?.length === 0}><SettingRow title={say("方向", "Direction")} note={say("插上普通鼠标以后，能给每只单独选", "Plug in an ordinary mouse to choose one for it")} /></If>
            <Skip id="wheelSkip" label={say("在这些应用里不管滚轮", "Leave the wheel alone in these apps")} />
          </Half>
        </View>
      </Scroll>
    </Frame>
  );
}

function Half(props: { title: string; label: string; id: string; command: string; on: boolean; picture: JSX.Element; children?: JSX.Element }) {
  return (
    <View style={{ flex: 1, gap: 12 }}>
      <View style={{ minHeight: 30, gap: 12, flexDirection: "row", alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{props.title}</Text>
        <Text style={{ fontSize: 12, color: page().sub }}>{props.on ? say("开着", "On") : say("关着，什么都不运行", "Off, nothing runs")}</Text>
        <Toggle bare label={props.label} value={props.on} onChange={(next) => void saveSetting(props.id, next)} />
      </View>
      <View style={{ height: 268, borderRadius: 16, overflow: "hidden", backgroundColor: page().shore }}>{props.picture}</View>
      <View>
        {props.children}
        <Shortcuts only={[props.command]} />
      </View>
    </View>
  );
}
const Skip = (props: { id: string; label: string }) => (
  <View style={{ paddingVertical: 11, gap: 9 }}>
    <Text style={{ fontSize: 13, color: page().text }}>{props.label}</Text>
    <AppsSetting id={props.id} label={props.label} />
  </View>
);
function Direction(props: { id: string; name: string }) {
  const label = () => say(`${props.name} 的方向`, `Direction for ${props.name}`);
  const now = () => (natural()[props.id] === undefined ? "system" : natural()[props.id] ? "natural" : "classic");
  const change = (value: string) => {
    const { [props.id]: _, ...rest } = natural();
    void natural.set(value === "system" ? rest : { ...rest, [props.id]: value === "natural" });
  };
  return (
    <SettingRow title={label()}>
      <Choices label={label()} value={now()} options={[{ value: "system", title: say("和系统设置一样", "Same as System Settings") }, { value: "natural", title: say("自然，内容跟着手指走", "Natural, content follows your finger") }, { value: "classic", title: say("传统，像 Windows", "Classic, like Windows") }]} onChange={change} />
    </SettingRow>
  );
}

/** 从上面看的一只鼠标。做事的键涂成强调色，线连到左边写着做什么的地方。 */
function Mouse(props: { lit: boolean }) {
  /** 每个下拉菜单多宽，线从它的右边开始。 */
  const wide = signal<Record<string, number>>({});
  return (
    <View style={{ flex: 1 }}>
      <Canvas
        style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}
        draw={(cx, { width }) => {
          const [w, h, top] = [116, 216, 26];
          const [left, middle] = [width - w - 24, width - 24 - w / 2];
          const paint = (id: string) => (props.lit && does(id) !== "none" ? accent() : fade(page().text, 0.28));
          const block = (x: number, y: number, wide: number, high: number, r: number, color: string) => { cx.fillStyle = color; cx.beginPath(); cx.roundRect(x, y, wide, high, r); cx.fill(); };
          for (const { id, at } of BUTTONS.slice(1)) block(left - 6, at - 26, 14, 52, 5, paint(id));
          block(left, top, w, h, 57, page().water);
          cx.strokeStyle = fade(page().text, 0.16);
          cx.lineWidth = 1;
          cx.beginPath(); cx.roundRect(left, top, w, h, 57); cx.stroke();
          cx.beginPath(); cx.moveTo(middle, top); cx.lineTo(middle, 98); cx.moveTo(left, 92); cx.quadraticCurveTo(middle, 104, left + w, 92); cx.stroke();
          block(middle - 8, BUTTONS[0].at - 21, 16, 42, 8, paint("middle"));
          for (const { id, at } of BUTTONS) {
            cx.strokeStyle = paint(id);
            cx.lineWidth = 1.5;
            cx.beginPath(); cx.moveTo(18 + (wide()[id] ?? 190) + 6, at); cx.lineTo(id === "middle" ? middle - 13 : left - 10, at); cx.stroke();
          }
        }}
      />
      <Each of={[...BUTTONS]} key={(b) => b.id}>
        {(button) => (
          <View style={{ position: "absolute", left: 18, top: button().at - 31, gap: 4 }}>
            <Text style={{ fontSize: 12, color: page().sub }}>{button().name()}</Text>
            <View style={{ alignSelf: "flex-start", maxWidth: 200 }} onLayout={({ bounds }) => wide.set({ ...wide(), [button().id]: bounds.size.width })}>
              <Choices label={button().name()} value={does(button().id)} options={ACTIONS()} onChange={(next) => void saveSetting(button().id, next)} />
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}

/** 滚轮每格之间隔多久、一格走多少，和 `native/Wheel.swift` 里一样地算。 */
const [GAP, SOFT, SPAN] = [130, 75, 620];
const travelled = (ms: number, step: number, smooth: boolean) => [0, GAP, 2 * GAP].reduce((sum, at) => sum + (ms < at ? 0 : smooth ? step * (1 - Math.exp(-(ms - at) / SOFT)) : step), 0);
/** 滚三格，页面走了多远。灰的一格一格跳，彩的是现在。 */
function Glide(props: { smooth: boolean; speed: number }) {
  const line = (color: string, dashed: boolean, title: string) => (
    <View style={{ gap: 7, flexDirection: "row", alignItems: "center" }}>
      <View style={{ width: 16, height: 3, borderRadius: 1.5, backgroundColor: color, opacity: dashed ? 0.6 : 1 }} />
      <Text style={{ fontSize: 12, color: page().sub }}>{title}</Text>
    </View>
  );
  return (
    <View style={{ flex: 1, padding: 18, gap: 10 }}>
      <Text style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("滚三格，页面走多远", "Three notches, how far the page moves")}</Text>
      <Canvas
        accessibilityLabel={props.smooth ? say("一条平滑上升的线", "A line that rises smoothly") : say("一条分三级的线", "A line in three steps")}
        style={{ flex: 1 }}
        draw={(cx, { width, height }) => {
          const y = (far: number) => height - 3 - (far / 300) * (height - 8);
          const trace = (smooth: boolean, color: string, thick: number) => {
            cx.beginPath();
            for (let x = 0; x <= width; x += 1.5) {
              const far = y(travelled((x / width) * SPAN - 40, props.speed, smooth));
              if (x) cx.lineTo(x, far);
              else cx.moveTo(x, far);
            }
            cx.strokeStyle = color;
            cx.lineWidth = thick;
            cx.lineJoin = cx.lineCap = "round";
            cx.stroke();
          };
          cx.strokeStyle = fade(page().text, 0.12);
          cx.lineWidth = 1;
          cx.beginPath(); cx.moveTo(0, height - 0.5); cx.lineTo(width, height - 0.5); cx.stroke();
          trace(false, fade(page().text, props.smooth ? 0.3 : 0.5), 1.5);
          if (props.smooth) trace(true, accent(), 3);
        }}
      />
      <View style={{ gap: 18, flexDirection: "row" }}>
        {line(page().sub, true, say("普通滚轮，一格一格跳", "Ordinary wheel, in jumps"))}
        <If when={props.smooth}>{line(accent(), false, say("平滑滚动", "Smooth scrolling"))}</If>
      </View>
    </View>
  );
}
