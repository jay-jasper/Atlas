// 鼠标自己的窗口：左边画着一只鼠标，每个键做什么就写在线的另一头；右边画着滚三格会怎么走。
import { accent, Act, AppsSetting, Desk as Frame, DeskBar, fade, input, page, perform, say, saveSetting, Segments, setting, SettingRow, Shortcuts, Symbol, toast, Toggle, Choices } from "atlas-sdk";
import { Canvas, cleanup, effect, type JSX, platform, resource, Scroll, signal, Text, untracked, View } from "nsh";
import { ShortcutInput } from "nsh/base";
import { Menu, windowState } from "nsh/desktop";
import { appList, appName } from "../shared/appList";
import { Slide } from "../shared/Controls";
import { type Combo, parseKeys } from "../shared/keys";
import { saved } from "../shared/saved";
import { type Chosen, follow, Picker, RunRow } from "./commands";
import { spell } from "./spell";

/** 每只鼠标的方向，按它的编号。没写的和系统一样。 */
export const natural = saved<Record<string, boolean>>("natural", {});
/** 每只鼠标的指针比原来快几倍。没写的不改。 */
export const speeds = saved<Record<string, number>>("speeds", {});
/** 选了“按一个快捷键”的键，按的是哪个。 */
export const combos = saved<Record<string, Combo>>("combos", {});
/** 选了“运行一条命令”的键，运行的是哪条。 */
export const runs = saved<Record<string, Chosen>>("runs", {});
/** 第 5 个以后的键各做什么，按系统给它的编号。用户按一下加进来的。 */
export const more = saved<Record<string, string>>("more", {});
/** 正等着用户按一下要加的键。 */
export const learning = signal(false);
/** 用户给某个应用挑的后退前进的发法，没写的由 Atlas 决定，见 `app/senses/MouseRules.swift` 的 `way`。 */
export const ways = saved<Record<string, "swipe" | "raw" | "keys">>("ways", {});
const mac = platform.os !== "windows";
const ACTIONS = (id: string) => [
  { value: "none", title: say("不更改", "Don’t change") }, { value: "back", title: say("后退", "Back") }, { value: "forward", title: say("前进", "Forward") },
  ...(id === "middle" ? [{ value: "auto", title: say("自动滚动", "Auto scroll") }] : []),
  { value: "drag", title: say("按住拖动切换桌面", "Drag to switch desktops") }, { value: "windows", title: say("显示所有窗口", "Show all windows") },
  ...(mac ? [{ value: "app", title: say("显示当前应用的窗口", "Show current app’s windows") }] : []), { value: "left", title: say("左侧桌面", "Desktop to the left") }, { value: "right", title: say("右侧桌面", "Desktop to the right") },
  { value: "copy", title: say("复制", "Copy") }, { value: "paste", title: say("粘贴", "Paste") }, { value: "close", title: say("关闭标签或窗口", "Close tab or window") },
  { value: "keys", title: say("按快捷键", "Press a shortcut") }, { value: "run", title: say("运行命令", "Run a command") },
  { value: "play", title: say("播放或暂停", "Play or pause") }, { value: "previous", title: say("上一首", "Previous track") }, { value: "next", title: say("下一首", "Next track") },
  { value: "louder", title: say("调高音量", "Volume up") }, { value: "quieter", title: say("调低音量", "Volume down") }, { value: "mute", title: say("静音", "Mute") },
];
/** `at` 是这个键在画里的高度，线和下拉菜单都对着它；`number` 是系统给它的编号。 */
export const BUTTONS = [
  { id: "middle", number: "2", at: 58, name: () => say("中键", "Middle button") },
  { id: "front", number: "4", at: 124, name: () => say("前侧键", "Front side button") },
  { id: "rear", number: "3", at: 190, name: () => say("后侧键", "Rear side button") },
] as const;
/** 全部能设的键：编号和它做什么。第 5 个以后的直接拿编号当名字。 */
export const buttons = () => [...BUTTONS.map(({ id, number }) => ({ id: id as string, number: number as string })), ...Object.keys(more()).map((id) => ({ id, number: id }))];
export const does = (id: string) => more()[id] ?? String(setting(id) ?? "none");
export const nameOf = (id: string) => BUTTONS.find((b) => b.id === id)?.name() ?? say(`第 ${Number(id) + 1} 个按键`, `Button ${Number(id) + 1}`);
/** 写在一句话里的叫法。 */
export const calledOf = (id: string) => (id === "front" ? say("前侧键", "Front side button") : id === "rear" ? say("后侧键", "Rear side button") : nameOf(id));
const put = (id: string, what: string) => void perform(() => (id in more() ? more.set({ ...more(), [id]: what }) : saveSetting(id, what)));
/** 程序说按了一个能加的键。 */
export async function learned(number: number): Promise<void> {
  learning.set(false);
  const id = String(number);
  if (id in more()) return toast(say(`${nameOf(id)}已在列表中`, `${nameOf(id)} is already in the list`));
  await more.set({ ...more(), [id]: "none" });
}

export function Desk() {
  const mice = resource(() => input.mice().catch(() => []));
  const names = () => (mice() ?? []).map((m) => m.name);
  const picking = signal<string | null>(null);
  /** 选了“运行一条命令”就马上接着挑。 */
  const change = (id: string, what: string) => { put(id, what); if (what === "run") picking.set(id); };
  follow(() => picking() !== null || buttons().some(({ id }) => does(id) === "run"));
  const [on, wheel, smooth] = [() => setting("on") === true, () => setting("wheel") === true, () => setting("smooth") !== false];
  return (
    <View style={{ flex: 1 }}>
    <Frame>
      <DeskBar clear title={say("鼠标", "Mouse")} note={names().length ? say(`已连接：${names().join("、")}`, `Connected: ${names().join(", ")}`) : mice() ? mac ? say("未连接普通鼠标。触控板和妙控鼠标不受影响。", "No ordinary mouse connected. Trackpads and Magic Mouse aren’t affected.") : say("未连接鼠标。触控板不受影响。", "No mouse connected. Touchpads aren’t affected.") : ""} />
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 4, paddingBottom: 28, gap: 28, flexDirection: "row", alignItems: "stretch" }}>
          <Half title={say("按键和指针", "Buttons and pointer")} label={say("鼠标增强", "Mouse enhancements")} id="on" on={on()} picture={<Mouse lit={on()} change={change} />}>
            <If when={buttons().some(({ id }) => does(id) === "drag")}>
              <Text style={{ paddingVertical: 8, fontSize: 12, lineHeight: 18, color: page().sub }}>{mac ? say("按住这个键向左移动，切换到右侧桌面；向右移动，切换到左侧桌面；向上显示所有窗口，向下显示当前应用的窗口。单击也会显示所有窗口。", "Hold the button and move left for the desktop on the right, or right for the one on the left. Move up to show all windows, or down for just the current app’s. A single click also shows all windows.") : say("按住这个键向左移动，切换到右侧桌面；向右移动，切换到左侧桌面；向上显示所有窗口。单击也会显示所有窗口。", "Hold the button and move left for the desktop on the right, or right for the one on the left. Move up, or click once, to show all windows.")}</Text>
            </If>
            <If when={does("middle") === "auto"}>
              <Text style={{ paddingVertical: 8, fontSize: 12, lineHeight: 18, color: page().sub }}>{say("按住中键并移动鼠标，页面会朝该方向持续滚动，移得越远滚得越快，松开即停。也可以单击开始，再次单击停止。点击链接时仍会打开链接。", "Hold the middle button and move the mouse. The page keeps scrolling that way, faster the farther you move, until you let go. You can also click to start and click again to stop. Links still open as usual.")}</Text>
            </If>
            <Each of={BUTTONS.map((b) => b.id)}>{(id) => <Detail id={id()} choose={() => picking.set(id())} />}</Each>
            <Each of={Object.keys(more())}>{(id) => <Another id={id()} change={(what) => change(id(), what)} choose={() => picking.set(id())} />}</Each>
            <If when={mac}><Learn on={on()} /></If>
            <Each of={mice() ?? []} key={(m) => m.key}>{(mouse) => <Speed id={mouse().key} name={mouse().name} />}</Each>
            <If when={mice()?.length === 0}><SettingRow title={say("指针速度", "Pointer speed")} note={say("连接普通鼠标后，可以为每只鼠标单独调节", "Connect an ordinary mouse to set its speed")} /></If>
            <SettingRow title={say("关闭指针加速度", "Turn off pointer acceleration")} note={say("手移动多远，指针就移动多远。关闭鼠标增强后会恢复原样。", "The pointer moves exactly as far as your hand. This is restored when you turn mouse buttons off.")}>
              <Toggle bare label={say("关闭指针加速度", "Turn off pointer acceleration")} value={setting("linear") === true} onChange={(next) => void saveSetting("linear", next)} />
            </SettingRow>
            <Rest />
          </Half>
          <View style={{ width: 1, backgroundColor: fade(page().text, 0.1) }} />
          <Half title={say("滚轮", "Wheel")} label={say("平滑滚动", "Smooth scrolling")} id="wheel" command="scroll" on={wheel()} picture={<Glide smooth={smooth()} speed={Number(setting("speed") ?? 60)} />}>
            <SettingRow title={say("顺滑效果", "Smooth motion")} note={say("关闭后只应用下方的滚动方向", "When off, only the direction below applies")}>
              <Toggle bare label={say("顺滑效果", "Smooth motion")} value={smooth()} onChange={(next) => void saveSetting("smooth", next)} />
            </SettingRow>
            <If when={smooth()}>
              <SettingRow title={say("每格滚动距离", "Distance per notch")}>
                <Segments label={say("每格滚动距离", "Distance per notch")} value={String(setting("speed") ?? "60")} options={[{ value: "35", title: say("近", "Short") }, { value: "60", title: say("中", "Medium") }, { value: "100", title: say("远", "Long") }]} onChange={(next) => void saveSetting("speed", next)} />
              </SettingRow>
            </If>
            <Each of={mice() ?? []} key={(m) => m.key}>{(mouse) => <Direction id={mouse().key} name={mouse().name} />}</Each>
            <If when={mice()?.length === 0}><SettingRow title={say("方向", "Direction")} note={say("连接普通鼠标后，可以为每只鼠标单独选择", "Connect an ordinary mouse to choose its direction")} /></If>
            <Skip id="wheelSkip" label={say("不更改滚轮的应用", "Apps where the wheel doesn’t change")} />
          </Half>
        </View>
      </Scroll>
    </Frame>
    <If when={picking()}>{(id) => <Picker title={say(`${calledOf(id())}运行的命令`, `Command for ${calledOf(id()).toLowerCase()}`)} now={runs()[id()]?.command} pick={(one) => runs.set({ ...runs(), [id()]: one })} close={() => picking.set(null)} />}</If>
    </View>
  );
}

function Half(props: { title: string; label: string; id: string; command?: string; on: boolean; picture: JSX.Element; children?: JSX.Element }) {
  return (
    <View style={{ flex: 1, gap: 12 }}>
      <View style={{ minHeight: 30, gap: 12, flexDirection: "row", alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{props.title}</Text>
        <Text style={{ fontSize: 12, color: page().sub }}>{props.on ? say("已打开", "On") : say("已关闭，不运行任何功能", "Off. Nothing is running.")}</Text>
        <Toggle bare label={props.label} value={props.on} onChange={(next) => void saveSetting(props.id, next)} />
      </View>
      <View style={{ height: 268, borderRadius: 16, overflow: "hidden", backgroundColor: page().shore }}>{props.picture}</View>
      <View>
        {props.children}
        <If when={props.command}>{(command) => <Shortcuts only={[command()]} />}</If>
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
      <Choices label={label()} value={now()} options={[{ value: "system", title: say("与系统设置相同", "Same as System Settings") }, { value: "natural", title: say("自然，内容跟随手指移动", "Natural, content follows your finger") }, { value: "classic", title: say("传统，像 Windows", "Classic, like Windows") }]} onChange={change} />
    </SettingRow>
  );
}

/** 选了“按一个快捷键”“运行一条命令”的键，还要再说是哪个。 */
function Detail(props: { id: string; choose: () => void }) {
  return (
    <View>
      <If when={does(props.id) === "keys"}><Press id={props.id} name={nameOf(props.id)} /></If>
      <If when={does(props.id) === "run"}><RunRow title={say(`${calledOf(props.id)}运行的命令`, `Command for ${calledOf(props.id).toLowerCase()}`)} one={runs()[props.id]} choose={props.choose} /></If>
    </View>
  );
}
/** 第 5 个以后的一个键。 */
function Another(props: { id: string; change: (what: string) => void; choose: () => void }) {
  const drop = () => {
    const { [props.id]: _, ...rest } = more();
    return more.set(rest);
  };
  return (
    <View>
      <SettingRow title={nameOf(props.id)}>
        <Choices label={nameOf(props.id)} value={does(props.id)} options={ACTIONS(props.id)} onChange={props.change} />
        <Act bare symbol="xmark" title={say(`移除${nameOf(props.id)}`, `Remove ${nameOf(props.id).toLowerCase()}`)} onPress={() => perform(drop)} />
      </SettingRow>
      <Detail id={props.id} choose={props.choose} />
    </View>
  );
}
/** 键多的鼠标：按一下，就知道是哪个。 */
function Learn(props: { on: boolean }) {
  // 切到别的窗口、关了窗口、关了开关，都不再等，免得吃掉用户后来按的
  effect(() => { if ((!props.on || windowState()?.focused === false) && untracked(learning)) learning.set(false); });
  cleanup(() => learning.set(false));
  const note = () => (!props.on ? say("请先打开鼠标增强，才能识别你按的是哪个键", "Turn on mouse buttons first so it can tell which one you press")
    : learning() ? say("现在请按一下要添加的键。如果没有反应，说明这个键由鼠标自带的软件控制。", "Press the button you want to add. If nothing happens, the mouse’s own software controls it.")
    : say("如果鼠标除中键和两个侧键外还有其他按键，也可以添加", "For mice with more buttons than the middle and two side ones"));
  return (
    <SettingRow title={say("更多按键", "More buttons")} note={note()}>
      <Act symbol={learning() ? undefined : "plus"} disabled={!props.on} title={learning() ? say("取消", "Cancel") : say("添加按键", "Add button")} onPress={() => learning.set(!learning())} />
    </SettingRow>
  );
}
/** 录是哪个快捷键。 */
function Press(props: { id: string; name: string }) {
  const focused = signal(false);
  const now = () => combos()[props.id];
  const label = () => say(`${props.name} 按的快捷键`, `Shortcut for ${props.name.toLowerCase()}`);
  const record = (text: string) => {
    const { [props.id]: _, ...rest } = combos();
    if (!text) return void perform(() => combos.set(rest));
    const combo = parseKeys(text);
    if (!combo) return toast(say("无法识别这个键，请换一个", "Couldn’t recognize that key. Try another."), true);
    void perform(() => combos.set({ ...rest, [props.id]: combo }));
  };
  return (
    <SettingRow title={label()} note={now() ? null : say("尚未录制，按下不会有反应", "No shortcut recorded yet, so the button does nothing")}>
      <ShortcutInput
        accessibilityLabel={label()}
        placeholder={say("录制快捷键", "Record shortcut")}
        value={now() ? spell(now()!) : ""}
        onChange={({ value }) => record(value)}
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        class="text-sm"
        style={{ ...{ color: now() ? page().text : page().sub }, minWidth: 104, height: 28, paddingHorizontal: 10, borderRadius: 8, justifyContent: "center", backgroundColor: page().selected, boxShadow: focused() ? `0 0 0 2px ${accent()}` : "none" }}
      />
    </SettingRow>
  );
}
/** 拉杆中间是不改，两头是 0.4 倍和 2.5 倍，往两边一样远的感觉一样。 */
const SPREAD = Math.log2(2.5) * 2;
const timesAt = (at: number) => Math.round(2 ** ((at - 0.5) * SPREAD) * 10) / 10;
function Speed(props: { id: string; name: string }) {
  const times = () => speeds()[props.id] ?? 1;
  const label = () => say(`${props.name} 的速度`, `Speed of ${props.name}`);
  const change = (next: number) => {
    const { [props.id]: _, ...rest } = speeds();
    if (next !== times()) void perform(() => speeds.set(next === 1 ? rest : { ...rest, [props.id]: next }));
  };
  return (
    <SettingRow title={label()} note={times() === 1 ? say("与系统设置相同", "Same as System Settings") : say(`默认速度的 ${times()} 倍`, `${times()}× default speed`)}>
      <If when={times() !== 1}><Act bare symbol="arrow.counterclockwise" title={say(`${props.name} 恢复默认速度`, `Reset speed of ${props.name}`)} onPress={() => change(1)} /></If>
      <View style={{ width: 150 }}><Slide label={label()} step={0.05} value={Math.log2(times()) / SPREAD + 0.5} onChange={(at) => change(timesAt(at))} /></View>
    </SettingRow>
  );
}

/** 不常改的收在一起，收着时也看得出改过什么。 */
function Rest() {
  const open = signal(false);
  const skipped = () => (setting<string[] | undefined>("skip") ?? []).length;
  const changed = () => [
    Number(setting("bounce") ?? 0) ? say("过滤连点", "filtering extra clicks") : "",
    skipped() ? say(`${skipped()} 个应用例外`, `${skipped()} ${skipped() === 1 ? "app" : "apps"} excluded`) : "",
    Object.keys(ways()).length ? say("已更改后退和前进", "back and forward changed") : "",
  ].filter(Boolean);
  const note = () => (changed().length ? say(`现在：${changed().join("、")}`, `Now: ${changed().join(", ")}`) : say("用于旧鼠标点一下变两下、某个应用里后退无效等情况", "For clicks that double or apps where Back does nothing"));
  return (
    <View>
      <View role="button" accessibilityLabel={say("连点、后退前进和例外", "Clicks, back and forward, exceptions")} accessibilityState={{ expanded: open() }} onPress={() => open.set(!open())} hoverStyle={{ opacity: 0.75 }} style={{ minHeight: 44, paddingVertical: 9, gap: 14, flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ fontSize: 13, color: page().text }}>{say("连点、后退前进和例外", "Clicks, back and forward, exceptions")}</Text>
          <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{note()}</Text>
        </View>
        <Symbol name={open() ? "chevron.up" : "chevron.down"} size={11} color={page().text} />
      </View>
      <If when={open()}>
        <SettingRow title={say("过滤连点", "Filter extra clicks")} note={say("旧鼠标点一下变成两下时打开。仍有连点时，请选更强的一档。", "Turn on if an old mouse clicks twice. Choose a stronger level if it still does.")}>
          <Segments label={say("过滤连点", "Filter extra clicks")} value={String(setting("bounce") ?? "0")} options={[{ value: "0", title: say("关", "Off") }, { value: "40", title: say("弱", "Light") }, { value: "70", title: say("中", "Medium") }, { value: "100", title: say("强", "Strong") }]} onChange={(next) => void saveSetting("bounce", next)} />
        </SettingRow>
        <Ways />
        <Skip id="skip" label={say("不更改按键的应用", "Apps where buttons don’t change")} />
        <Shortcuts only={["toggle"]} />
      </If>
    </View>
  );
}
function Ways() {
  const add = () => Menu.popup(appList().filter((a) => !ways()[a.id]).map((a) => ({ label: a.name, onSelect: () => void perform(() => ways.set({ ...ways(), [a.id]: "keys" })) })));
  const drop = (id: string) => {
    const { [id]: _, ...rest } = ways();
    return ways.set(rest);
  };
  // 先读好，点“加应用”时马上就有
  appList();
  return (
    <View style={{ paddingVertical: 9, gap: 9 }}>
      <View style={{ gap: 3 }}>
        <Text style={{ fontSize: 13, color: page().text }}>{say("后退和前进无效的应用", "Apps where back and forward do nothing")}</Text>
        <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("默认会为每个应用选择合适的方式。如果某个应用没有反应，可以添加到这里并换一种方式。", "The right method is chosen for each app automatically. If an app doesn’t respond, add it here and try another method.")}</Text>
      </View>
      <Each of={Object.keys(ways())} key={(id) => id}>
        {(id) => (
          <View style={{ minHeight: 30, gap: 8, flexDirection: "row", alignItems: "center" }}>
            <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{appName(id())}</Text>
            <Choices label={say(`在 ${appName(id())} 里的后退方式`, `How to go back in ${appName(id())}`)} value={ways()[id()] ?? "keys"} options={[{ value: "keys", title: mac ? say("按 ⌘[ 和 ⌘]", "Press ⌘[ and ⌘]") : say("按 Alt 和左右方向键", "Press Alt with the left and right arrows") }, ...(mac ? [{ value: "swipe" as const, title: say("模拟两指轻扫", "Simulate a two-finger swipe") }] : []), { value: "raw", title: say("直接发送侧键", "Send the side button as is") }]} onChange={(next) => void perform(() => ways.set({ ...ways(), [id()]: next }))} />
            <Act bare symbol="xmark" title={say(`移除 ${appName(id())}`, `Remove ${appName(id())}`)} onPress={() => perform(() => drop(id()))} />
          </View>
        )}
      </Each>
      <View style={{ flexDirection: "row" }}><Act symbol="plus" title={say("添加应用", "Add app")} onPress={add} /></View>
    </View>
  );
}

/** 从上面看的一只鼠标。做事的键涂成强调色，线连到左边写着做什么的地方。 */
function Mouse(props: { lit: boolean; change: (id: string, what: string) => void }) {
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
              <Choices label={button().name()} value={does(button().id)} options={ACTIONS(button().id)} onChange={(next) => props.change(button().id, next)} />
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}

/** 滚轮每格之间隔多久、一格走多少，和 `app/senses/Rolling.swift` 里一样地算。 */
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
      <Text style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("滚动三格时页面移动的距离", "How far the page moves in three notches")}</Text>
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
        {line(page().sub, true, say("普通滚轮，一格一格跳动", "Ordinary wheel, in jumps"))}
        <If when={props.smooth}>{line(accent(), false, say("平滑滚动", "Smooth scrolling"))}</If>
      </View>
    </View>
  );
}
