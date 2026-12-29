// 点菜单栏图标开的小窗：一张小屏幕，点哪放哪，拖一块就占那一块。
import { accent, Act, fade, type FrontWindow, page, type Rect, say, setting } from "atlas-sdk";
import { PanResponder, resource, signal, Text, View } from "nsh";
import { type Cells, drag, type Spot } from "./board";
import { FRAMES, previewOf, type Saved } from "./moves";

const WIDTH = 272;
const CELLS: Cells = [6, 4];
/** 单击时按九宫格猜：四角是四分之一，边上是半屏，正中是铺满。 */
const ZONE = [["top-left", "top", "top-right"], ["left", "fill", "right"], ["bottom-left", "bottom", "bottom-right"]] as const;
export const zoneAt = ([x, y]: Spot) => ZONE[y < 0.28 ? 0 : y > 0.72 ? 2 : 1]![x < 0.28 ? 0 : x > 0.72 ? 2 : 1]!;
const ROW = ["third-left", "third-center", "third-right", "two-thirds-left", "two-thirds-right", "comfortable"];

export interface GlanceProps {
  /** 会动的是哪个窗口；没有权限或没有窗口是 `null`。 */
  look: () => Promise<FrontWindow | null>;
  saved: Saved[];
  move: (command: string) => unknown;
  draw: (frame: Rect) => unknown;
  use: (saved: Saved) => unknown;
  tile: (sideBySide: boolean) => unknown;
  layouts: { id: string; title: string }[];
  layout: (id: string) => unknown;
  /** 以后不动这个应用的窗口，或者反过来。 */
  leave: (app: { id: string; name: string }) => unknown;
  more: () => unknown;
}

export function Glance(props: GlanceProps) {
  const front = resource(() => props.look().catch(() => null));
  const area = (): Rect => front()?.screens[front()!.screen]?.area ?? [0, 0, 1440, 900];
  const height = () => Math.round(Math.min(WIDTH * 1.2, (WIDTH * area()[3]) / area()[2]));
  const skipped = () => (setting<string[] | undefined>("ignore") ?? []).includes(front()?.app ?? "");
  const hint = signal<Rect | null>(null);
  const share = (x: number, y: number): Spot => [Math.min(0.999, Math.max(0, x / WIDTH)), Math.min(0.999, Math.max(0, y / height()))];
  let held: { from: Spot; at: Spot; moved: boolean } | null = null;
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: ({ locationX: x, locationY: y }) => void (held = { from: share(x, y), at: [x, y], moved: false }),
    onPanResponderMove: (_, { dx, dy }) => {
      if (!held || (!held.moved && Math.hypot(dx, dy) < 5)) return;
      held.moved = true;
      hint.set(drag("new", null, held.from, share(held.at[0] + dx, held.at[1] + dy), CELLS));
    },
    onPanResponderRelease: () => {
      if (!held) return;
      const { moved, from } = held;
      held = null;
      const frame = hint();
      if (moved && frame) props.draw(frame);
      else props.move(zoneAt(from));
    },
    onPanResponderTerminate: () => { held = null; hint.set(null); },
  });
  const now = (): Rect | null => {
    const one = front();
    if (!one) return null;
    const [ax, ay, aw, ah] = area();
    const [x, y, w, h] = one.bounds;
    return [(x - ax) / aw, (y - ay) / ah, w / aw, h / ah];
  };
  const box = (frame: Rect) => ({ position: "absolute" as const, left: frame[0] * WIDTH, top: frame[1] * height(), width: frame[2] * WIDTH, height: frame[3] * height() });
  return (
    <View style={{ padding: 14, gap: 12 }}>
      <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{front() ? say(`把“${front()!.name}”放到`, `Place ${front()!.name}`) : say("没有找到能放的窗口", "No window to place")}</Text>
      <View
        {...pan.panHandlers}
        accessible
        accessibilityLabel={say("点哪放哪，拖一块就占那一块", "Click where the window should go, or drag out an area")}
        onMouseMove={(e) => { if (!held) hint.set(FRAMES[zoneAt(share(e.position.x, e.position.y))]!); }}
        onMouseLeave={() => { if (!held) hint.set(null); }}
        style={{ width: WIDTH, height: height(), borderRadius: 10, overflow: "hidden", cursor: "crosshair", backgroundColor: fade(page().text, 0.07) }}
      >
        <If when={now()}>{(frame) => <View style={{ ...box(frame()), borderRadius: 6, backgroundColor: fade(page().text, 0.12), pointerEvents: "none" }} />}</If>
        <If when={hint()}>{(frame) => <View style={{ ...box(frame()), padding: 3, pointerEvents: "none" }}><View style={{ flex: 1, borderRadius: 7, backgroundColor: fade(accent(), 0.85) }} /></View>}</If>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
        <Each of={ROW}>{(id) => <Thumb title={TITLES[id()]!()} frame={FRAMES[id()]!} onPress={() => props.move(id())} />}</Each>
        <Each of={props.saved.slice(0, 12)} key={(one) => one.id}>{(one) => <Thumb title={one().title} frame={previewOf(one(), area())} own onPress={() => props.use(one())} />}</Each>
      </View>
      <If when={props.layouts.length}>
        <View role="group" accessibilityLabel={say("整套布局", "Layouts")} style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Each of={props.layouts.slice(0, 6)} key={(one) => one.id}>{(one) => <View style={{ maxWidth: WIDTH }}><Act symbol="rectangle.3.group" title={one().title} onPress={() => props.layout(one().id)} /></View>}</Each>
        </View>
      </If>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
        <Act bare symbol="arrow.uturn.backward" title={say("还原", "Restore")} onPress={() => props.move("restore")} />
        <Act bare symbol="rectangle.center.inset.filled" title={say("居中", "Center")} onPress={() => props.move("center")} />
        <If when={(front()?.screens.length ?? 1) > 1}><Act bare symbol="display.2" title={say("去下一块屏幕", "Next display")} onPress={() => props.move("next-screen")} /></If>
        <Act bare symbol="square.grid.2x2" title={say("整理本屏", "Arrange windows on this display")} onPress={() => props.tile(false)} />
        <Act bare symbol="rectangle.split.3x1" title={say("并排本屏的窗口", "Put windows side by side")} onPress={() => props.tile(true)} />
        <If when={front()}>{(one) => <Act bare symbol="nosign" on={skipped() || undefined} title={skipped() ? say(`又可以动“${one().name}”`, `Let Atlas move ${one().name}`) : say(`以后不动“${one().name}”`, `Leave ${one().name} alone`)} onPress={() => props.leave({ id: one().app, name: one().name })} />}</If>
        <View style={{ flex: 1 }} />
        <Act title={say("布局工作台", "Layout studio")} onPress={() => props.more()} />
      </View>
    </View>
  );
}

const TITLES: Record<string, () => string> = {
  "third-left": () => say("左边三分之一", "Left third"), "third-center": () => say("中间三分之一", "Center third"), "third-right": () => say("右边三分之一", "Right third"),
  "two-thirds-left": () => say("左边三分之二", "Left two thirds"), "two-thirds-right": () => say("右边三分之二", "Right two thirds"), comfortable: () => say("合适大小", "Comfortable size"),
};

/** 一个位置的小图。自己存的用强调色。 */
function Thumb(props: { title: string; frame: Rect; own?: boolean; onPress: () => unknown }) {
  return (
    <View role="button" accessibilityLabel={props.title} onPress={() => void props.onPress()} hoverStyle={{ backgroundColor: fade(accent(), 0.2) }} style={{ width: 39, height: 28, borderRadius: 6, overflow: "hidden", backgroundColor: fade(page().text, 0.07) }}>
      <View style={{ position: "absolute", left: 3 + props.frame[0] * 33, top: 3 + props.frame[1] * 22, width: Math.max(4, props.frame[2] * 33), height: Math.max(4, props.frame[3] * 22), borderRadius: 3, backgroundColor: props.own ? accent() : fade(page().text, 0.45) }} />
    </View>
  );
}
