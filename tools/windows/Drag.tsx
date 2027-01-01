// “拖动”页：左边一块屏幕，点它的边和角，换成拖到那里要放哪；右边是拖窗口时的几样帮手。
import { accent, Act, fade, type FrontWindow, inkOn, page, perform, type Rect, say, Segments, setting, SideHead, windows } from "atlas-sdk";
import { cleanup, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { saved } from "../shared/saved";
import { type Group, groupOf } from "./board";
import { Card } from "./Card";
import { allSaved } from "./Custom";
import { allSpots, boxOf, type Edges, FIRST, frameOf, MOST, placeAt, type Side, SIDES, type Spot, split, withPlace } from "./edges";
import { titleOf } from "./keys";
import { FRAMES } from "./moves";
import { Monitor, Thumb } from "./parts";

export const edges = saved<Edges>("edges", FIRST);

const SIDE = 388;
const GROUPS: [Group, () => string][] = [
  ["halves", () => say("半屏", "Halves")], ["thirds", () => say("三分", "Thirds")], ["quarters", () => say("四分", "Quarters")], ["others", () => say("其他", "Others")],
];
const NAMES: Record<string, () => string> = {
  left: () => say("左边", "Left edge"), right: () => say("右边", "Right edge"), top: () => say("上边", "Top edge"), bottom: () => say("下边", "Bottom edge"),
  topLeft: () => say("左上角", "Top left corner"), topRight: () => say("右上角", "Top right corner"), bottomLeft: () => say("左下角", "Bottom left corner"), bottomRight: () => say("右下角", "Bottom right corner"),
};
const sideOf = (spot: Spot) => (SIDES as readonly string[]).includes(spot.edge) ? (spot.edge as Side) : null;

export function Drag(props: { screen: FrontWindow["screens"][number]; /** macOS 自己的贴靠开着。 */ system: boolean; draw: () => void }) {
  const spot = signal<Spot | null>(null);
  const over = signal<Spot | null>(null);
  /** 正停在哪个位置上，先看看它有多大。 */
  const trying = signal<string | null>(null);
  /** 刚换回原来的，还能反悔。 */
  const before = signal<Edges | null>(null);
  /** 换过几段的，再换回来还在。 */
  const kept = new Map<string, string[]>();
  const own = () => allSaved().filter((one) => "frame" in one);
  const nameOf = (id: string) => own().find((one) => one.id === id)?.title ?? (FRAMES[id] ? titleOf(id) : say("无", "None"));
  /** 这一格写什么。角上空着不是没反应，是照碰到的那条边放。 */
  const landsOn = (one: Spot) => {
    const id = placeAt(edges(), one);
    return !sideOf(one) && !frameOf(id, own()) ? say("与相邻的边相同", "same as the edge") : nameOf(id);
  };
  const on = () => setting("edge") === true;
  const say1 = (one: Spot) => {
    const count = sideOf(one) ? edges()[sideOf(one)!].length : 1;
    return count > 1 ? say(`${NAMES[one.edge]!()}第 ${one.at + 1} 段`, `${NAMES[one.edge]!()}, part ${one.at + 1}`) : NAMES[one.edge]!();
  };
  const store = (next: Edges) => perform(() => edges.set(next));
  const choose = (id: string) => {
    before.set(null);
    trying.set(null);
    return store(withPlace(edges(), spot()!, id));
  };
  const cut = (count: number) => {
    const side = sideOf(spot()!)!;
    kept.set(`${side}${edges()[side].length}`, edges()[side]);
    spot.set({ edge: side, at: Math.min(spot()!.at, count - 1) });
    before.set(null);
    return store({ ...edges(), [side]: kept.get(`${side}${count}`) ?? split(side, count) });
  };
  const changed = () => JSON.stringify(edges()) !== JSON.stringify(FIRST);
  const reset = () => {
    const mine = before();
    before.set(mine ? null : edges());
    spot.set(null);
    return store(mine ?? FIRST);
  };
  const shadow = (): Rect | undefined => {
    if (trying() !== null) return frameOf(trying()!, own());
    const one = over() ?? spot();
    return one ? frameOf(placeAt(edges(), one), own()) : undefined;
  };
  const same = (a: Spot | null, b: Spot) => a?.edge === b.edge && a.at === b.at;
  effect(() => {
    const off = keymap.bind("escape", () => spot.set(null), { when: "always", scope: "window" });
    cleanup(() => off());
  });

  const Choice = (one: { id: string; title: string; frame?: Rect }) => {
    const chosen = () => {
      const now = placeAt(edges(), spot()!);
      return now === one.id || (one.id === "" && !frameOf(now, own()));
    };
    return (
      <View
        role="radio"
        accessibilityLabel={one.title}
        accessibilityState={{ checked: chosen() }}
        onPress={() => void choose(one.id)}
        onMouseEnter={() => trying.set(one.id)}
        onMouseLeave={() => { if (trying() === one.id) trying.set(null); }}
        hoverStyle={{ backgroundColor: page().selected }}
        style={{ width: (SIDE - 29) / 4, paddingVertical: 8, paddingHorizontal: 2, gap: 6, borderRadius: 10, alignItems: "center", backgroundColor: chosen() ? fade(accent(), 0.16) : "transparent" }}
      >
        <If when={one.frame} else={<View style={{ width: 48, height: 34, alignItems: "center", justifyContent: "center" }}><View style={{ width: 44, height: 28, borderRadius: 4, borderWidth: 1, borderStyle: "dashed", borderColor: fade(page().sub, 0.6) }} /></View>}>
          {(frame) => <Thumb frame={frame()} screen={props.screen} width={48} height={34} />}
        </If>
        <Text style={{ fontSize: 11, lineHeight: 14, numberOfLines: 2, textAlign: "center", fontWeight: chosen() ? 600 : 400, color: page().text }}>{one.title}</Text>
      </View>
    );
  };
  const Choices = (some: { of: { id: string; title: string; frame?: Rect }[] }) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap" }}><Each of={some.of} key={(one) => one.id}>{(one) => <Choice {...one()} />}</Each></View>
  );

  return (
    <View style={{ flex: 1, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore }}>
      <View style={{ flex: 1, paddingHorizontal: 26, paddingTop: 22, paddingBottom: 20, gap: 18 }}>
        <Monitor screen={props.screen} label={say("屏幕的边和角", "Edges and corners of the display")} onPress={() => spot.set(null)}>
          {(_, size) => {
            const thick = () => Math.round(Math.min(46, Math.min(size().width, size().height) * 0.13));
            // 画在一圈格子里面，不被格子盖住
            const inside = ([x, y, w, h]: Rect) => {
              const [wide, tall] = [size().width - 2 * thick(), size().height - 2 * thick()];
              return { left: thick() + x * wide, top: thick() + y * tall, width: w * wide, height: h * tall };
            };
            return (
              <View style={{ position: "absolute", left: 0, top: 0, ...size(), opacity: on() ? 1 : 0.45 }}>
                <View style={{ position: "absolute", left: thick(), right: thick(), top: thick(), bottom: thick(), padding: 16, gap: 5, alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
                  <If when={!shadow()}>
                    <Text style={{ fontSize: 15, fontWeight: 600, textAlign: "center", color: page().text }}>{over() ? say(`${say1(over()!)}：${landsOn(over()!)}`, `${say1(over()!)}: ${landsOn(over()!)}`) : say("点击一条边或一个角进行更改", "Click an edge or a corner to change it")}</Text>
                    <Text style={{ fontSize: 12, lineHeight: 18, textAlign: "center", color: page().sub }}>{say("将窗口拖到该处，会按图示位置放置", "Drag a window there and it’s placed as shown")}</Text>
                  </If>
                </View>
                <If when={shadow()}>
                  {(frame) => (
                    <View testID="shadow" style={{ transitionProperty: "all", transitionDuration: 180, transitionTimingFunction: "ease-out", position: "absolute", ...inside(frame()), padding: 3, pointerEvents: "none" }}>
                      <View style={{ flex: 1, borderRadius: 7, borderWidth: 2, borderColor: accent(), backgroundColor: fade(accent(), 0.22), alignItems: "center", justifyContent: "center" }}>
                        <Text style={{ paddingHorizontal: 8, fontSize: 14, fontWeight: 600, numberOfLines: 1, color: page().text }}>{nameOf(trying() ?? placeAt(edges(), (over() ?? spot())!))}</Text>
                      </View>
                    </View>
                  )}
                </If>
                <Each of={allSpots(edges())} key={(one) => `${one.edge}${one.at}`}>
                  {(one) => {
                    const box = () => boxOf(edges(), one(), size().width, size().height, thick());
                    const picked = () => same(spot(), one());
                    const frame = () => frameOf(placeAt(edges(), one()), own());
                    return (
                      <View
                        testID={`edge-${one().edge}-${one().at}`}
                        role="button"
                        accessibilityLabel={say(`${say1(one())}：${landsOn(one())}`, `${say1(one())}: ${landsOn(one())}`)}
                        accessibilityState={{ selected: picked() }}
                        onPress={() => spot.set(picked() ? null : one())}
                        onMouseEnter={() => over.set(one())}
                        onMouseLeave={() => { if (same(over(), one())) over.set(null); }}
                        style={{ position: "absolute", left: box()[0], top: box()[1], width: box()[2], height: box()[3], padding: 2 }}
                      >
                        <View style={{ flex: 1, borderRadius: 7, alignItems: "center", justifyContent: "center", backgroundColor: picked() ? accent() : page().water, boxShadow: picked() ? "none" : `0 0 0 1px ${same(over(), one()) ? accent() : fade(page().text, 0.12)}`, pointerEvents: "none" }}>
                          <If when={frame()} else={<View style={{ width: 10, height: 2, borderRadius: 1, backgroundColor: picked() ? inkOn(accent()) : fade(page().sub, 0.6) }} />}>
                            {(it) => <Mini frame={it()} color={picked() ? inkOn(accent()) : accent()} pale={picked() ? fade(inkOn(accent()), 0.3) : fade(page().text, 0.13)} wide={thick() > 38 ? 26 : 20} />}
                          </If>
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            );
          }}
        </Monitor>
        <View style={{ minHeight: 34, gap: 12, flexDirection: "row", alignItems: "center" }}>
          <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, numberOfLines: 2, color: page().sub }}>{!on() ? say("“拖到屏幕边缘”已关闭，更改暂不生效", "“Snap at screen edges” is off, so changes here have no effect yet") : say("所有屏幕共用此设置。两台显示器相接的边也可以使用，将指针停留片刻即可", "All displays share these. The edge between two displays works too: pause the pointer there")}</Text>
          <If when={before() || changed()}><Act title={before() ? say("恢复我的设置", "Restore mine") : say("全部恢复默认", "Reset all")} onPress={reset} /></If>
        </View>
      </View>

      <View style={{ width: SIDE, borderLeftWidth: 1, borderColor: page().shore }}>
        <Scroll style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 14, paddingBottom: 26 }}>
            <If when={spot()} else={
              <>
                <SideHead>{say("屏幕边缘", "At a screen edge")}</SideHead>
                <Card id="edge" title={say("拖到屏幕边缘", "Snap at screen edges")} note={say("拖动标题栏，到屏幕边缘松手", "Drag a title bar to an edge and release")} />
                <If when={props.system}>
                  <View style={{ marginHorizontal: 10, marginVertical: 4, padding: 12, gap: 9, borderRadius: 10, alignItems: "flex-start", backgroundColor: page().water }}>
                    <Text style={{ fontSize: 12, lineHeight: 17, color: page().text }}>{say("macOS 自带的平铺功能已开启，屏幕边缘目前由系统管理。如需使用此处的设置，请在系统设置的“窗口”中关闭两个“拖移窗口…”开关。", "macOS tiling is on, so it handles the screen edges. To use these, turn off the two “Drag windows to…” switches under “Windows” in System Settings.")}</Text>
                    <Act title={say("打开系统设置", "Open System Settings")} onPress={() => perform(() => windows.openTiling())} />
                  </View>
                </If>
                <Card id="assist" title={say("填充另一半", "Fill the other half")} note={say("贴靠到半屏后，选择另一半的窗口", "After filling one half, choose a window for the other")} />
                <SideHead>{say("拖动时", "While you drag")}</SideHead>
                <Card id="center" title={say("居中线", "Center lines")} note={say("靠近屏幕中央时显示参考线，松手即可对齐", "Lines appear near the center. Release to align")} />
                <Card id="areas" title={say("按住 ⇧ 放入自定位置", "Hold ⇧ for your own positions")} note={own().length ? say(`屏幕上会显示你绘制的 ${own().length} 个位置，拖入即可放置`, own().length === 1 ? "Your own position shows on the screen. Drop the window into it" : `Your ${own().length} positions show on the screen. Drop the window into one`) : say("请先绘制一个位置，再开启此项", "Draw a position of your own first")} />
                <If when={!own().length}><View style={{ paddingLeft: 91, flexDirection: "row" }}><Act symbol="plus" title={say("绘制位置", "Draw position")} onPress={() => props.draw()} /></View></If>
              </>
            }>
              {(one) => (
                <>
                  <View style={{ marginTop: 12, paddingHorizontal: 10, height: 32, flexDirection: "row", alignItems: "center" }}>
                    <Text role="header" style={{ flex: 1, fontSize: 15, fontWeight: 700, color: page().text }}>{say(`拖到${say1(one())}时，放置到`, say1(one()))}</Text>
                    <Act title={say("完成", "Done")} onPress={() => spot.set(null)} />
                  </View>
                  <If when={sideOf(one())}>
                    {(side) => (
                      <View style={{ paddingHorizontal: 10, paddingVertical: 8, gap: 12, flexDirection: "row", alignItems: "center" }}>
                        <Text style={{ flex: 1, fontSize: 13, color: page().text }}>{say("此边的分段数", "Parts on this edge")}</Text>
                        <Segments label={say("此边的分段数", "Parts on this edge")} value={String(edges()[side()].length)} options={Array.from({ length: MOST }, (_, i) => ({ value: String(i + 1), title: String(i + 1) }))} onChange={(n) => void cut(Number(n))} />
                      </View>
                    )}
                  </If>
                  <View role="radiogroup" accessibilityLabel={say("放置位置", "Placement")}>
                    <If when={own().length}>
                      <SideHead>{say("自定", "Custom")}</SideHead>
                      <Choices of={own().map((mine) => ({ id: mine.id, title: mine.title, frame: frameOf(mine.id, own()) }))} />
                    </If>
                    <Each of={GROUPS} key={([id]) => id}>
                      {(group) => (
                        <>
                          <SideHead>{group()[1]()}</SideHead>
                          <Choices of={[...Object.keys(FRAMES).filter((id) => groupOf(id) === group()[0]).map((id) => ({ id, title: titleOf(id), frame: FRAMES[id] })), ...(group()[0] === "others" ? [{ id: "", title: sideOf(one()) ? say("无", "None") : say("与相邻的边相同", "Same as the edge") }] : [])]} />
                        </>
                      )}
                    </Each>
                  </View>
                </>
              )}
            </If>
          </View>
        </Scroll>
      </View>
    </View>
  );
}

/** 边上格子里那么小的图。 */
function Mini(props: { frame: Rect; color: string; pale: string; wide: number }) {
  const tall = () => Math.round(props.wide * 0.66);
  return (
    <View style={{ width: props.wide, height: tall(), borderRadius: 3, backgroundColor: props.pale }}>
      <View style={{ position: "absolute", left: props.frame[0] * props.wide, top: props.frame[1] * tall(), width: Math.max(2, props.frame[2] * props.wide), height: Math.max(2, props.frame[3] * tall()), borderRadius: 2, backgroundColor: props.color }} />
    </View>
  );
}
