// 剪辑台的时间轴：刻度和章节、画面和声音、每段放大；遮住的、藏起摄像头的，有了才多一行。用录像里的时间，剪掉的地方变淡，点剪刀放回来。
import { accent, fade, inkOn, page, say, Symbol } from "atlas-sdk";
import { effect, Image, PanResponder, Scroll, type ScrollRef, signal, Text, untracked, View } from "nsh";
import { clock } from "../shared/Timeline";
import { gaps, heal, move, type Part, partAt, resize, room, type Span, stepOf, stretch, type Zoom } from "./cut";
import { type Mask, rowsOf } from "./place";

/** 按住拖。`grab` 记下开始时的样子，`move` 收到一共拖了多少点，`tap` 是没拖就松手。 */
export const dragged = (on: { grab?: (x: number) => void; move: (dx: number, dy: number) => void; tap?: () => void }) => {
  let far = false;
  return PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: ({ locationX }) => { far = false; on.grab?.(locationX); },
    onPanResponderMove: (_, { dx, dy }) => { if ((far ||= Math.abs(dx) > 3 || Math.abs(dy) > 3)) on.move(dx, dy); },
    onPanResponderRelease: () => { if (!far) on.tap?.(); },
  }).panHandlers;
};

/** 选中的那一段：放大、遮住、藏起摄像头。 */
export type Pick = { kind: "zooms" | "masks" | "hides"; n: number };
export interface LanesProps {
  length: number;
  chapters: { at: number; title: string }[];
  /** 垫在底下的画面和声音，还没画好是空的。 */
  strip: string;
  parts: Part[];
  zooms: Zoom[];
  masks: Mask[];
  hides: Span[];
  at: number;
  picked: Pick | null;
  /** 时间轴放大几倍。 */
  wide: number;
  onWide: (next: number) => void;
  seek: (t: number) => void;
  change: (next: { parts?: Part[]; zooms?: Zoom[]; masks?: Mask[]; hides?: Span[] }) => void;
  pick: (one: Pick | null) => void;
}
const [FILM, TALL, NEAR, SLIM] = [22, 46, 76, 24];
export function Lanes(props: LanesProps) {
  const view = signal(0);
  let scroll: ScrollRef | undefined;
  let offset = 0;
  const full = () => view() * props.wide;
  const x = (t: number) => (t / props.length) * full();
  const span = (dx: number) => (full() ? (dx / full()) * props.length : 0);
  const marks = () => { const step = stepOf(props.length, full()); return Array.from({ length: Math.floor(props.length / step) + 1 }, (_, n) => n * step); };
  const now = () => partAt(props.parts, props.at);

  const rows = () => rowsOf(props.masks);
  /** 遮住的那几行一共多高：叠得多了就压薄，不把画面挤没。 */
  const deep = () => Math.max(1, ...rows().map((n) => n + 1));
  const thin = () => Math.max(9, Math.min(SLIM, 72 / deep()));
  const masksTall = () => (props.masks.length ? deep() * thin() + 4 : 0);
  const tall = () => 118 + masksTall() + (props.hides.length ? SLIM + 4 : 0);

  // 放大时间轴，指针留在原来的地方；放着的时候跟着走
  let before = 1;
  effect(() => {
    const wide = props.wide;
    untracked(() => {
      if (wide === before) return;
      const from = (props.at / props.length) * view();
      const next = Math.max(0, from * wide - (from * before - offset));
      before = wide;
      setTimeout(() => scroll?.scrollTo({ x: next, animated: false }), 0); // 等它先变宽
    });
  });
  effect(() => {
    const at = x(props.at);
    if (props.wide > 1 && view() && (at < offset || at > offset + view())) scroll?.scrollTo({ x: Math.max(0, at - 60), animated: false });
  });

  let began = 0;
  const scrub = dragged({ grab: (at) => { began = span(at); props.pick(null); props.seek(began); }, move: (dx) => props.seek(began + span(dx)) });
  let where = 0;
  const empty = dragged({
    grab: (at) => { where = span(at); }, move: () => {},
    tap: () => {
      const slot = room(props.zooms, where, props.length);
      if (!slot) return;
      const zooms = [...props.zooms, { ...slot, x: 0.5, y: 0.5, scale: 1.8 }].sort((a, b) => a.from - b.from);
      props.change({ zooms });
      props.pick({ kind: "zooms", n: zooms.findIndex((z) => z.from === slot.from) });
    },
  });

  const Edge = (one: { n: number; side: "from" | "to" }) => {
    const part = () => props.parts[one.n]!;
    const on = () => now() === one.n;
    let old = 0;
    const pull = dragged({
      grab: () => { old = part()[one.side]; },
      move: (dx) => { const parts = stretch(props.parts, one.n, one.side, old + span(dx), props.length); props.change({ parts }); props.seek(parts[one.n]![one.side]); },
    });
    const thick = () => (on() ? 11 : 6);
    return (
      <View
        {...pull} role="adjustable" accessibilityLabel={one.side === "from" ? say(`第 ${one.n + 1} 段的开头`, `Start of part ${one.n + 1}`) : say(`第 ${one.n + 1} 段的结尾`, `End of part ${one.n + 1}`)}
        accessibilityValue={{ now: part()[one.side], min: 0, max: props.length, text: clock(part()[one.side], true) }}
        style={{ position: "absolute", top: 0, bottom: 0, [one.side === "from" ? "left" : "right"]: 0, width: thick(), alignItems: "center", justifyContent: "center", cursor: "ew-resize", backgroundColor: fade(accent(), on() ? 1 : 0.7) }}
      >
        <If when={on()}><View style={{ width: 2, height: 16, borderRadius: 1, backgroundColor: inkOn(accent()) }} /></If>
      </View>
    );
  };

  /** 时间轴上的一段：整个能挪，两头能拖。`walls` 是不能和旁边的叠着。 */
  const Bar = (one: { kind: Pick["kind"]; n: number; all: Span[]; walls?: boolean; top: number; tall: number; symbol?: string; text: string; label: string }) => {
    const me = () => one.all[one.n]!;
    const on = () => props.picked?.kind === one.kind && props.picked.n === one.n;
    const wide = () => x(me().to - me().from);
    let old = me();
    const near = (): [Span[], number] => (one.walls ? [one.all, one.n] : [[old], 0]);
    const set = (next: Span) => props.change({ [one.kind]: one.all.map((was, n) => (n === one.n ? next : was)) });
    const grab = () => { old = me(); props.pick({ kind: one.kind, n: one.n }); };
    const slide = dragged({ grab, move: (dx) => { const next = move(...near(), old, span(dx), props.length); set(next); props.seek(Math.min(next.from + (one.kind === "zooms" ? 0.9 : 0), next.to)); } });
    const ink = () => (on() ? inkOn(accent()) : page().text);
    const Side = (part: { side: "from" | "to" }) => {
      const pull = dragged({ grab, move: (dx) => set(resize(...near(), old, span(dx), props.length, part.side)) });
      return <View {...pull} accessibilityLabel={part.side === "from" ? say("拖动以调整开始时间", "Drag to change where it starts") : say("拖动以调整结束时间", "Drag to change where it ends")} style={{ position: "absolute", [part.side === "from" ? "left" : "right"]: 0, top: 0, bottom: 0, width: 8, cursor: "ew-resize", backgroundColor: fade(ink(), 0.25) }} />;
    };
    return (
      <View style={{ position: "absolute", left: x(me().from), width: Math.max(18, wide()), top: one.top, height: one.tall, borderRadius: Math.min(7, one.tall / 3), overflow: "hidden", backgroundColor: on() ? accent() : fade(accent(), one.symbol ? 0.24 : 0.4) }}>
        <View {...slide} role="button" accessibilityLabel={one.label} accessibilityState={{ selected: on() }} onAccessibilityAction={() => props.pick({ kind: one.kind, n: one.n })} style={{ flex: 1, paddingLeft: 14, gap: 5, flexDirection: "row", alignItems: "center" }}>
          <If when={one.symbol && wide() > 34 && one.tall > 15}><Symbol name={one.symbol!} size={11} color={ink()} /></If>
          <Text style={{ fontSize: one.symbol ? 11 : 12, fontWeight: 600, numberOfLines: 1, pointerEvents: "none", color: ink() }}>{wide() > (one.symbol ? 110 : 50) && one.tall > 15 ? one.text : ""}</Text>
        </View>
        <Side side="from" />
        <Side side="to" />
      </View>
    );
  };

  return (
    <View onLayout={({ bounds }) => view.set(bounds.size.width)} onPinch={({ delta }) => props.onWide(props.wide * (1 + delta))} style={{ height: tall() }}>
      <Scroll ref={(node) => (scroll = node)} horizontal onScroll={(e) => { offset = e.offset.x; }} style={{ height: tall() }}>
        <View style={{ width: full(), height: tall() }}>
          <View {...scrub} style={{ position: "absolute", left: 0, right: 0, top: 0, height: FILM + TALL + 4 }}>
            <Each of={view() ? marks() : []} key={(t) => t}>
              {(t) => <Text style={{ position: "absolute", left: x(t()) + 4, top: 2, fontSize: 11, fontVariant: ["tabular-nums"], pointerEvents: "none", color: page().sub }}>{x(t()) < full() - 34 && !props.chapters.some((c) => x(c.at) > x(t()) - 10 && x(c.at) < x(t()) + 40) ? clock(t()) : ""}</Text>}
            </Each>
            <View style={{ position: "absolute", left: 0, right: 0, top: FILM, height: TALL, borderRadius: 8, overflow: "hidden", pointerEvents: "none", backgroundColor: page().selected }}>
              <If when={props.strip}>{(src) => <Image src={src()} fadeDuration={160} style={{ width: full(), height: TALL, objectFit: "fill" }} />}</If>
              <Each of={gaps(props.parts, props.length)} key="index">
                {(g) => <View style={{ position: "absolute", left: x(g().from), width: x(g().to - g().from), top: 0, bottom: 0, backgroundColor: fade(page().panel, 0.84) }} />}
              </Each>
            </View>
          </View>
          <View {...empty} style={{ position: "absolute", left: 0, right: 0, top: NEAR, height: 34, borderRadius: 8, justifyContent: "center", backgroundColor: page().water }}>
            <If when={!props.zooms.length}><Text style={{ paddingHorizontal: 12, fontSize: 12, pointerEvents: "none", color: page().sub }}>{say("点击空白处，在该时刻添加放大", "Click an empty spot to add a zoom at that moment")}</Text></If>
          </View>

          <Each of={props.parts} key="index">
            {(p, n) => (
              <View style={{ position: "absolute", left: x(p().from), width: Math.max(4, x(p().to - p().from)), top: FILM, height: TALL, borderRadius: 7, overflow: "hidden", pointerEvents: "box-none", boxShadow: `inset 0 0 0 ${now() === n() ? 2 : 1}px ${fade(accent(), now() === n() ? 1 : 0.55)}` }}>
                <Edge n={n()} side="from" />
                <Edge n={n()} side="to" />
                <If when={p().speed !== 1}>
                  <View style={{ position: "absolute", left: 16, top: 5, height: 18, paddingHorizontal: 7, borderRadius: 9, justifyContent: "center", pointerEvents: "none", backgroundColor: accent() }}><Text style={{ fontSize: 11, fontWeight: 600, color: inkOn(accent()) }}>{`${p().speed}×`}</Text></View>
                </If>
              </View>
            )}
          </Each>
          <Each of={gaps(props.parts, props.length)} key="index">
            {(g) => (
              <View
                role="button" accessibilityLabel={say(`恢复剪掉的 ${clock(g().from, true)} 到 ${clock(g().to, true)}`, `Restore the cut from ${clock(g().from, true)} to ${clock(g().to, true)}`)}
                onPress={() => props.change({ parts: heal(props.parts, g()) })}
                hoverStyle={{ backgroundColor: page().shore }}
                style={{ position: "absolute", left: x((g().from + g().to) / 2) - 11, top: FILM + TALL / 2 - 11, width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: page().selected }}
              >
                <Symbol name="scissors" size={11} color={page().text} />
              </View>
            )}
          </Each>
          <Each of={props.chapters} key="index">
            {(c) => (
              <View role="button" accessibilityLabel={say(`章节 ${c().title}，${clock(c().at)}`, `Chapter ${c().title}, ${clock(c().at)}`)} onPress={() => props.seek(c().at)} style={{ position: "absolute", left: x(c().at) - 9, top: 1, width: 18, height: 18, alignItems: "center", justifyContent: "center" }}>
                <Symbol name="bookmark.fill" size={11} color={accent()} />
              </View>
            )}
          </Each>

          <Each of={props.zooms} key="index">
            {(z, i) => <Bar kind="zooms" n={i()} all={props.zooms} walls top={NEAR + 3} tall={28} text={`${z().scale}×`} label={say(`放大 ${z().scale} 倍，${clock(z().from, true)} 到 ${clock(z().to, true)}`, `${z().scale}× zoom, ${clock(z().from, true)} to ${clock(z().to, true)}`)} />}
          </Each>
          <Each of={props.masks} key="index">
            {(m, i) => <Bar kind="masks" n={i()} all={props.masks} top={114 + (rows()[i()] ?? 0) * thin()} tall={thin() - 2} symbol="eye.slash" text={say("遮挡", "Covered")} label={say(`遮挡区域，${clock(m().from, true)} 到 ${clock(m().to, true)}`, `Covered area, ${clock(m().from, true)} to ${clock(m().to, true)}`)} />}
          </Each>
          <Each of={props.hides} key="index">
            {(h, i) => <Bar kind="hides" n={i()} all={props.hides} walls top={114 + masksTall()} tall={SLIM - 2} symbol="person.crop.circle.badge.xmark" text={say("已隐藏摄像头", "Camera hidden")} label={say(`隐藏摄像头，${clock(h().from, true)} 到 ${clock(h().to, true)}`, `Camera hidden, ${clock(h().from, true)} to ${clock(h().to, true)}`)} />}
          </Each>
          <View style={{ position: "absolute", left: Math.min(x(props.at), Math.max(0, full() - 2)), top: 16, width: 2, height: tall() - 22, borderRadius: 1, pointerEvents: "none", backgroundColor: page().text }} />
        </View>
      </Scroll>
    </View>
  );
}
