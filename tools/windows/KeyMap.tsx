// 键位图：一张小表，再按一个键就把窗口放过去。按住 `⌃⌥` 不动时也用它，只给看，不接键。
import { fade, type FrontWindow, page, type Rect, say } from "atlas-sdk";
import { keymap, signal, Text, View } from "nsh";
import { displays, Window, type WindowRef } from "nsh/desktop";
import { keyOf, label, lettersNow, MAP, titleOf } from "./keys";
import { FRAMES } from "./moves";
import { Thumb } from "./parts";

const WIDTH = 380;
const SHORT: Record<string, () => string> = { center: () => say("居中", "Center"), restore: () => say("撤销", "Undo"), "next-screen": () => say("下一屏", "Next display") };
/** 数字键选的：用户自己的位置和布局。 */
export interface Extra {
  id: string;
  title: string;
  /** 布局没有。 */
  frame?: Rect;
}
export interface KeyMapProps {
  front: FrontWindow | null;
  extras: Extra[];
  /** 选了一个；不写是只给看的。 */
  choose?: (id: string) => unknown;
}

export function KeyMap(props: KeyMapProps) {
  const over = signal<string | null>(null);
  const active = props.choose !== undefined;
  const found = lettersNow(!active);
  const extras = active ? props.extras.slice(0, 9) : [];
  const screen = props.front?.screens[props.front.screen] ?? { frame: [0, 0, 1440, 900] as Rect, area: [0, 25, 1440, 875] as Rect };
  const has = (id: string) => (active || found.has(id)) && (id !== "next-screen" || (props.front?.screens.length ?? 1) > 1);
  const rows = MAP.filter((row) => row.some(has));
  const nameOf = (id: string) => extras.find((one) => one.id === id)?.title ?? titleOf(id);
  if (active) {
    const here = { when: "always", scope: "window" } as const;
    const pick = (id: string) => () => void props.choose!(id);
    for (const [id, key] of found) if (has(id)) keymap.bind(key, pick(id), here);
    extras.forEach((one, i) => keymap.bind(String(i + 1), pick(one.id), here));
  }
  const Cap = (cap: { text: string }) => (
    <View style={{ minWidth: 22, height: 22, paddingHorizontal: 5, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: page().selected }}><Text style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{cap.text}</Text></View>
  );
  const press = (id: string) => (active ? { role: "button" as const, onPress: () => void props.choose!(id), hoverStyle: { backgroundColor: page().selected } } : {});
  return (
    <View style={{ padding: 14, gap: 11 }}>
      <Text testID="map-title" style={{ paddingHorizontal: 2, fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>
        {over() ? nameOf(over()!) : active ? (props.front ? say(`按一个键放置“${props.front.name}”`, `Press a key to place ${props.front.name}`) : say("按一个键", "Press a key")) : rows.length ? say("按住 ⌃⌥ 的同时按键", "Keep holding ⌃⌥ and press") : say("还没有以 ⌃⌥ 开头的快捷键", "No shortcuts start with ⌃⌥ yet")}
      </Text>
      <View style={{ gap: 6 }}>
        <Each of={rows} key={(row) => row[0]!}>
          {(row) => (
            <View style={{ gap: 6, flexDirection: "row" }}>
              <Each of={row()}>
                {(id) => (!has(id()) ? <View style={{ flex: 1, paddingHorizontal: 9 }} /> : (
                  <View {...press(id())} accessibilityLabel={nameOf(id())} onMouseEnter={() => over.set(id())} onMouseLeave={() => { if (over() === id()) over.set(null); }} style={{ flex: 1, height: 42, paddingHorizontal: 9, gap: 6, borderRadius: 9, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.08)}` }}>
                    <If when={FRAMES[id()]} else={<Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().text }}>{SHORT[id()]?.() ?? ""}</Text>}>{(frame) => <Thumb frame={frame()} screen={screen} width={38} height={26} />}</If>
                    <If when={found.get(id())}>{(key) => <Cap text={label(key())} />}</If>
                  </View>
                ))}
              </Each>
            </View>
          )}
        </Each>
      </View>
      <If when={extras.length}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Each of={extras} key={(one) => one.id}>
            {(one, i) => (
              <View {...press(one().id)} accessibilityLabel={one().title} onMouseEnter={() => over.set(one().id)} onMouseLeave={() => { if (over() === one().id) over.set(null); }} style={{ width: (WIDTH - 28 - 6) / 2, height: 34, paddingHorizontal: 8, gap: 8, borderRadius: 9, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.08)}` }}>
                <Cap text={String(i() + 1)} />
                <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().text }}>{one().title}</Text>
                <If when={one().frame}>{(frame) => <Thumb frame={frame()} screen={screen} width={28} height={18} />}</If>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={active}><Text style={{ paddingHorizontal: 2, fontSize: 11, color: page().sub }}>{keyOf("keys")?.keys ? say(`按 Esc 关闭。按 ${label(keyOf("keys")!.keys)} 可随时显示`, `Press Esc to close. Press ${label(keyOf("keys")!.keys)} to show it again`) : say("按 Esc 关闭", "Press Esc to close")}</Text></If>
    </View>
  );
}

let open: { ref: WindowRef; active: boolean } | undefined;
/** 收起。`passive` 是只收起按着 `⌃⌥` 看的那种。 */
export const closeMap = (passive = false) => { if (open && !(passive && open.active)) open.ref.close(); };
export const mapOpen = () => open?.active === true;
/** 放在正在用的窗口中间，整张都留在那块屏里。 */
export function showMap(props: KeyMapProps): void {
  closeMap();
  const active = props.choose !== undefined;
  const height = 372;
  const at = props.front?.screen ?? 0;
  const area = (displays()[at] ?? displays()[0])?.visibleBounds;
  const frame = props.front?.screens[at]?.area;
  // 窗口的位置在 Windows 上是像素，按占屏幕的几分之几换算
  const middle = (axis: 0 | 1) => {
    if (!area) return 0;
    const [from, long, own] = axis === 0 ? [area.origin.x, area.size.width, WIDTH] : [area.origin.y, area.size.height, height];
    const share = frame ? (props.front!.bounds[axis] + props.front!.bounds[axis + 2]! / 2 - frame[axis]) / frame[axis + 2]! : 0.5;
    return Math.round(Math.min(Math.max(from + long * share - own / 2, from + 8), from + long - own - 8));
  };
  const ref = Window.open(
    () => <View style={{ borderRadius: 16, overflow: "hidden", backgroundColor: page().panel, boxShadow: `0 0 0 1px ${page().shore}` }}><KeyMap {...props} /></View>,
    {
      id: "keymap", title: say("键位图", "Key map"), kind: "panel", frame: "none", transparent: true, shadow: true, resizable: false, sizeToContent: "height", level: "floating",
      focusable: active, activate: active, closeOnBlur: active, closeOnEscape: active,
      defaultSize: { width: WIDTH, height }, defaultPosition: { x: middle(0), y: middle(1) },
    },
  );
  const mine = { ref, active };
  open = mine;
  ref.on("close", () => { if (open === mine) open = undefined; });
  if (active) ref.focus();
}
