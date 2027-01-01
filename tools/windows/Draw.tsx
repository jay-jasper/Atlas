// 画一个新位置，或者改一个：按真实比例画的屏幕上打着格子，拖一块，起个名字存下来。平时不出现。
import { accent, Act, BAR, fade, type FrontWindow, inkOn, page, perform, type Rect, say, toast } from "atlas-sdk";
import { Canvas, cleanup, computed, effect, keymap, PanResponder, signal, Text, View } from "nsh";
import { TitleBar } from "nsh/base";
import { type Cells, drag, grab, type Hold, same } from "./board";
import { allSaved, forget, keep } from "./Custom";
import { previewOf, type Saved } from "./moves";
import { Box, CURSORS, KeyChip, NameBox } from "./parts";
import { dropped } from "./undo";

const RULER = { left: 34, top: 28 };
const EDGE = 26;
const MOST = 24;
const HANDLES = [[0, 0], [0.5, 0], [1, 0], [0, 0.5], [1, 0.5], [0, 1], [0.5, 1], [1, 1]] as const;

const percent = (n: number) => `${+(n * 100).toFixed(1)}%`;
/** 应用的名字太长时，按钮不能撑开。 */
const short = (name: string) => (name.length > 12 ? `${name.slice(0, 11)}…` : name);

export interface DrawProps {
  screen: FrontWindow["screens"][number];
  /** 改哪一个；不写是画新的。 */
  own?: Saved;
  /** 一进来就问要不要删。 */
  remove?: boolean;
  /** 能放过来试试的窗口叫什么。 */
  behind?: string;
  place: (saved: Saved) => Promise<unknown>;
  back: () => void;
}
export function Draw(props: DrawProps) {
  const cells = signal<Cells>([12, 6]);
  /** 正在改的那个；从按点定大小的开始拖，就变成一个新的。 */
  const id = signal<string | null>(props.own?.id ?? null);
  const old = () => allSaved().find((one) => one.id === id());
  const frame = signal<Rect | null>(props.own ? previewOf(props.own, props.screen.area) : null);
  const name = signal(props.own?.title ?? "");
  const sure = signal(props.remove === true);
  const dirty = computed(() => {
    const one = old();
    return !!one && !!frame() && (name().trim() !== one.title || !same(frame()!, previewOf(one, props.screen.area)));
  });
  const redraw = (next: Rect) => {
    if (frame() && same(next, frame()!)) return;
    const one = old();
    if (one && !("frame" in one)) {
      id.set(null);
      name.set("");
    }
    frame.set(next);
    sure.set(false);
  };
  const saved = (): Saved => {
    const one = old();
    const title = name().trim();
    // 按点定大小的，只改名时不变成比例
    if (one && "size" in one) return { ...one, title };
    return { id: one?.id ?? `custom-${Date.now().toString(36)}`, title, frame: frame()! };
  };
  const save = async () => {
    if (!frame() || (old() && !dirty())) return;
    if (!name().trim()) return toast(say("请先输入名称", "Enter a name first"), true);
    const next = saved();
    if (!(await keep(next, props.screen.area))) {
      return toast(
        allSaved().length >= 100
          ? say("最多可保存 100 个位置，请先删除一些", "You can keep up to 100 positions. Delete some first")
          : say("未能保存，请重试。绘制的内容仍在", "Couldn’t save. Try again. Your drawing is still here"),
        true,
      );
    }
    toast(say(`已保存“${next.title}”，点击右下角可录制快捷键`, `Saved “${next.title}”. Click its corner to add a shortcut`));
    props.back();
  };
  const remove = async () => {
    const one = old()!;
    if (!(await dropped(one.id, one.title, () => forget(one.id), () => keep(one, props.screen.area)))) return toast(say("未能删除，请重试", "Couldn’t delete it. Try again"), true);
    props.back();
  };
  const place = () => {
    const now = frame();
    const one = old();
    if (now && props.behind) return props.place(one && "size" in one ? one : { id: one?.id ?? "studio", title: "", frame: now });
  };
  const nudge = (dx: number, dy: number, resize: boolean) => () => {
    const [columns, rows] = cells();
    const now = frame();
    redraw(now ? drag(resize ? [dx ? 1 : 0, dy ? 1 : 0] : [0, 0], now, [0, 0], [dx / columns, dy / rows], cells()) : [0, 0, 1 / columns, 1 / rows]);
  };
  const steps = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] } as const;
  const here = { when: "always", scope: "window" } as const;
  effect(() => {
    const off = [
      keymap.bind("mod+s", () => void perform(save), here),
      keymap.bind("mod+enter", () => void perform(place), here),
      keymap.bind("escape", () => (frame() && !old() ? frame.set(null) : props.back()), here),
    ];
    for (const [key, [dx, dy]] of Object.entries(steps)) {
      // 在名字框里，方向键还是移光标
      off.push(keymap.bind(key, nudge(dx, dy, false), { scope: "window", repeat: true }), keymap.bind(`shift+${key}`, nudge(dx, dy, true), { scope: "window", repeat: true }));
    }
    cleanup(() => off.forEach((stop) => stop()));
  });

  return (
    <View style={{ flex: 1 }}>
      <TitleBar style={{ height: BAR, paddingLeft: 98, paddingRight: 16, gap: 10, alignItems: "center" }}>
        <Act symbol="chevron.left" title={say("返回", "Back")} onPress={props.back} />
        <Text role="header" style={{ flex: 1, marginLeft: 4, fontSize: 17, fontWeight: 700, numberOfLines: 1, color: page().text }}>{old() ? say(`编辑“${old()!.title}”`, `Edit ${old()!.title}`) : say("新位置", "New position")}</Text>
        <Stepper unit={[say("列", "columns"), say("一列", "one column")]} value={cells()[0]} onChange={(n) => cells.set([n, cells()[1]])} />
        <Stepper unit={[say("行", "rows"), say("一行", "one row")]} value={cells()[1]} onChange={(n) => cells.set([cells()[0], n])} />
      </TitleBar>
      <View style={{ flex: 1, borderTopWidth: 1, borderColor: page().shore }}>
        <Board screen={props.screen} cells={cells()} frame={frame()} title={name()} onChange={redraw} onClear={() => { if (!old()) frame.set(null); }} />
      </View>
      <View style={{ height: 84, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore, backgroundColor: page().water }}>
        <If when={frame()} else={
          <View style={{ flex: 1, paddingHorizontal: 22, gap: 4, justifyContent: "center" }}>
            <Text style={{ fontSize: 14, fontWeight: 600, color: page().text }}>{say("在屏幕上拖选区域，即可创建新位置", "Drag to select an area and create a new position")}</Text>
            <Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{say("可在上方调整行数和列数。按方向键移动一格，按住 ⇧ 调整大小", "Adjust the rows and columns above if needed. Use the arrow keys to move it, and hold ⇧ to resize")}</Text>
          </View>
        }>
          {(now) => (
            <>
              <Box flex caption={old() ? say("名称", "Name") : say("新位置的名称", "New position")}>
                <NameBox hint={say("输入名称，例如“左侧窄条”", "Name, such as “Narrow left”")} value={name()} onChange={name.set} onSubmit={() => void perform(save)} />
              </Box>
              <Box width={176} caption={say("宽和高", "Size")}>
                <Text style={{ fontSize: 14, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{`${percent(now()[2])} × ${percent(now()[3])}`}</Text>
                <Text style={{ fontSize: 11, fontVariant: ["tabular-nums"], color: page().sub }}>{say(`${Math.round(now()[2] * props.screen.area[2])} × ${Math.round(now()[3] * props.screen.area[3])} 点`, `${Math.round(now()[2] * props.screen.area[2])} × ${Math.round(now()[3] * props.screen.area[3])} pt`)}</Text>
              </Box>
              <If when={old()}>{(one) => <Box width={150} caption={say("快捷键", "Shortcut")}><View style={{ alignItems: "flex-start" }}><KeyChip id={one().id} title={one().title} /></View></Box>}</If>
              <View style={{ paddingHorizontal: 16, gap: 8, flexDirection: "row", alignItems: "center" }}>
                <If when={sure()} else={
                  <>
                    <If when={props.behind}>{(app) => <Act title={say(`将“${short(app())}”移到这里`, `Move ${short(app())} here`)} onPress={() => perform(place)} />}</If>
                    <If when={old()}><Act title={say("删除", "Delete")} onPress={() => sure.set(true)} /></If>
                    <If when={!old() || dirty()}><Act strong title={old() ? say("保存修改", "Save changes") : say("保存", "Save")} onPress={() => perform(save)} /></If>
                  </>
                }>
                  <Text style={{ maxWidth: 170, fontSize: 12, lineHeight: 16, numberOfLines: 2, color: page().text }}>{say("快捷键会一并删除", "Its shortcut is deleted too")}</Text>
                  <Act title={say("保留", "Keep")} onPress={() => sure.set(false)} />
                  <Act strong title={say("删除", "Delete")} onPress={() => perform(remove)} />
                </If>
              </View>
            </>
          )}
        </If>
      </View>
    </View>
  );
}

function Stepper(props: { unit: [many: string, one: string]; value: number; onChange: (value: number) => void }) {
  const button = (sign: string, label: string, by: number) => {
    const off = () => props.value + by < 1 || props.value + by > MOST;
    return (
      <View role="button" accessibilityLabel={label} disabled={off()} onPress={() => props.onChange(props.value + by)} hoverStyle={{ backgroundColor: page().shore }} activeStyle={{ opacity: 0.6 }} disabledStyle={{ opacity: 0.35 }} style={{ width: 26, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" }}>
        <Text style={{ fontSize: 15, lineHeight: 18, color: page().text }}>{sign}</Text>
      </View>
    );
  };
  return (
    <View role="group" accessibilityLabel={`${props.value} ${props.unit[0]}`} style={{ flexShrink: 0, height: 28, padding: 2, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: page().selected }}>
      {button("−", say(`减少${props.unit[1]}`, `Remove ${props.unit[1]}`), -1)}
      <Text style={{ minWidth: 34, textAlign: "center", fontSize: 12, fontWeight: 500, fontVariant: ["tabular-nums"], color: page().text }}>{`${props.value} ${props.unit[0]}`}</Text>
      {button("+", say(`增加${props.unit[1]}`, `Add ${props.unit[1]}`), 1)}
    </View>
  );
}

function Board(props: { screen: FrontWindow["screens"][number]; cells: Cells; frame: Rect | null; title: string; onChange: (frame: Rect) => void; onClear: () => void }) {
  const size = signal({ width: 0, height: 0 });
  const over = signal<Hold>("new");
  /** 屏幕和里面能放窗口的部分，在板上占哪。 */
  const spots = computed(() => {
    const [fx, fy, fw, fh] = props.screen.frame;
    const [ax, ay, aw, ah] = props.screen.area;
    const [width, height] = [size().width - RULER.left - EDGE * 2, size().height - RULER.top - EDGE * 2];
    const scale = Math.max(0, Math.min(width / fw, height / fh));
    const [left, top] = [RULER.left + EDGE + (width - fw * scale) / 2, RULER.top + EDGE + (height - fh * scale) / 2];
    return { screen: [left, top, fw * scale, fh * scale] as Rect, area: [left + (ax - fx) * scale, top + (ay - fy) * scale, aw * scale, ah * scale] as Rect };
  });
  let held: { hold: Hold; start: Rect | null; from: [number, number]; moved: boolean } | null = null;
  const share = (x: number, y: number): [number, number] => [x / spots().area[2], y / spots().area[3]];
  // 拖出板外也接着算，所以按移动了多远，不看指针在哪个控件上
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: ({ locationX: x, locationY: y }) => {
      held = { hold: grab(props.frame, [x, y], [spots().area[2], spots().area[3]]), start: props.frame, from: [x, y], moved: false };
    },
    onPanResponderMove: (_, { dx, dy }) => {
      if (!held || (!held.moved && Math.hypot(dx, dy) < 4)) return;
      held.moved = true;
      const [x, y] = held.from;
      props.onChange(drag(held.hold, held.start, share(x, y), share(x + dx, y + dy), props.cells));
    },
    onPanResponderRelease: () => {
      if (held && !held.moved && held.hold === "new") props.onClear();
      held = null;
    },
    onPanResponderTerminate: () => void (held = null),
  });
  const cursor = () => (over() === "new" ? "crosshair" : CURSORS[String(over())]);
  return (
    <View style={{ flex: 1, overflow: "hidden" }} onLayout={({ bounds }) => size.set(bounds.size)}>
      <Canvas
        style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" }}
        draw={(cx, { width, height }) => {
          const { screen: [sx, sy, sw, sh], area: [ax, ay, aw, ah] } = spots();
          const [text, sub, tint] = [page().text, page().sub, accent()];
          const line = (x1: number, y1: number, x2: number, y2: number) => {
            cx.beginPath();
            cx.moveTo(x1, y1);
            cx.lineTo(x2, y2);
            cx.stroke();
          };
          cx.lineWidth = 1;
          // 图纸的细格
          for (let n = 0, x = RULER.left; x < width; x += 13, n++) {
            cx.strokeStyle = fade(text, n % 5 ? 0.035 : 0.075);
            line(x + 0.5, RULER.top, x + 0.5, height);
          }
          for (let n = 0, y = RULER.top; y < height; y += 13, n++) {
            cx.strokeStyle = fade(text, n % 5 ? 0.035 : 0.075);
            line(RULER.left, y + 0.5, width, y + 0.5);
          }
          // 屏幕，菜单栏和程序坞占的地方暗一点
          cx.shadowColor = "rgba(0, 0, 0, 0.22)";
          cx.shadowBlur = 22;
          cx.shadowOffsetY = 8;
          cx.fillStyle = page().water;
          cx.beginPath();
          cx.roundRect(sx, sy, sw, sh, 8);
          cx.fill();
          cx.shadowColor = "transparent";
          cx.save();
          cx.beginPath();
          cx.roundRect(sx, sy, sw, sh, 8);
          cx.clip();
          cx.fillStyle = fade(text, 0.1);
          cx.fillRect(sx, sy, sw, ay - sy);
          cx.fillRect(sx, ay + ah, sw, sy + sh - ay - ah);
          cx.fillRect(sx, ay, ax - sx, ah);
          cx.fillRect(ax + aw, ay, sx + sw - ax - aw, ah);
          cx.restore();
          cx.strokeStyle = fade(text, 0.28);
          cx.beginPath();
          cx.roundRect(sx, sy, sw, sh, 8);
          cx.stroke();
          // 能吸附的格线，和尺子上的刻度
          const [columns, rows] = props.cells;
          for (let i = 0; i <= columns; i++) {
            const x = ax + (aw * i) / columns;
            cx.strokeStyle = fade(sub, 0.3);
            if (i && i < columns) line(x, ay, x, ay + ah);
            cx.strokeStyle = fade(sub, 0.7);
            line(x, RULER.top - ((2 * i) % columns ? 5 : 9), x, RULER.top);
          }
          for (let i = 0; i <= rows; i++) {
            const y = ay + (ah * i) / rows;
            cx.strokeStyle = fade(sub, 0.3);
            if (i && i < rows) line(ax, y, ax + aw, y);
            cx.strokeStyle = fade(sub, 0.7);
            line(RULER.left - ((2 * i) % rows ? 5 : 9), y, RULER.left, y);
          }
          cx.strokeStyle = fade(text, 0.14);
          line(0, RULER.top + 0.5, width, RULER.top + 0.5);
          line(RULER.left + 0.5, 0, RULER.left + 0.5, height);
          // 尺子上的字：没选时标出全长，选了就标这一块
          const [x, y, w, h] = props.frame ?? [0, 0, 1, 1];
          const ink = props.frame ? tint : sub;
          cx.font = "tabular-nums 600 11px system-ui";
          cx.textAlign = "center";
          cx.textBaseline = "middle";
          const across = (from: number, to: number, label: string) => {
            if (props.frame) {
              cx.fillStyle = fade(tint, 0.16);
              cx.fillRect(from, 0, to - from, RULER.top);
              cx.strokeStyle = tint;
              line(from, 0, from, RULER.top);
              line(to, 0, to, RULER.top);
            }
            cx.fillStyle = ink;
            if (cx.measureText(label).width < to - from) cx.fillText(label, (from + to) / 2, 10);
          };
          across(ax + x * aw, ax + (x + w) * aw, String(Math.round(w * props.screen.area[2])));
          cx.save();
          cx.translate(0, height);
          cx.rotate(-Math.PI / 2);
          // 转了以后从下往上量；宽度换成左边尺子的
          const [from, to] = [height - (ay + (y + h) * ah), height - (ay + y * ah)];
          if (props.frame) {
            cx.fillStyle = fade(tint, 0.16);
            cx.fillRect(from, 0, to - from, RULER.left);
            cx.strokeStyle = tint;
            line(from, 0, from, RULER.left);
            line(to, 0, to, RULER.left);
          }
          cx.fillStyle = ink;
          const tall = String(Math.round(h * props.screen.area[3]));
          if (cx.measureText(tall).width < to - from) cx.fillText(tall, (from + to) / 2, 12);
          cx.restore();
        }}
      />
      <View
        testID="board"
        accessibilityLabel={say(`屏幕示意图，${props.cells[0]} 列 ${props.cells[1]} 行。用方向键移动，按住 ⇧ 调整大小`, `Display, ${props.cells[0]} columns by ${props.cells[1]} rows. Arrow keys move the area, hold ⇧ to resize`)}
        {...pan.panHandlers}
        onMouseMove={(e) => {
          if (!held) over.set(grab(props.frame, [e.position.x, e.position.y], [spots().area[2], spots().area[3]]));
        }}
        style={{ position: "absolute", left: spots().area[0], top: spots().area[1], width: spots().area[2], height: spots().area[3], cursor: cursor() }}
      >
        <If when={props.frame}>
          {(now) => {
            const [w, h] = [() => now()[2] * spots().area[2], () => now()[3] * spots().area[3]];
            return (
              <View
                testID="area"
                role="status"
                accessibilityLabel={say(`距左 ${percent(now()[0])}，距上 ${percent(now()[1])}，宽 ${percent(now()[2])}，高 ${percent(now()[3])}`, `${percent(now()[0])} from the left, ${percent(now()[1])} from the top, ${percent(now()[2])} wide, ${percent(now()[3])} tall`)}
                style={{ position: "absolute", pointerEvents: "none", left: now()[0] * spots().area[2], top: now()[1] * spots().area[3], width: w(), height: h(), alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: accent(), backgroundColor: fade(accent(), 0.2) }}
              >
                <If when={w() > 90 && h() > 44}>
                  <Text style={{ maxWidth: Math.max(0, w() - 24), fontSize: Math.min(20, 11 + w() / 50), fontWeight: 600, numberOfLines: 1, color: page().text }}>{props.title}</Text>
                  <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().text }}>{`${percent(now()[2])} × ${percent(now()[3])}`}</Text>
                </If>
                <Each of={HANDLES} key="index">
                  {(handle) => <View style={{ position: "absolute", left: handle()[0] * w() - 6, top: handle()[1] * h() - 6, width: 8, height: 8, borderRadius: 2, borderWidth: 1.5, borderColor: accent(), backgroundColor: inkOn(accent()) }} />}
                </Each>
              </View>
            );
          }}
        </If>
      </View>
    </View>
  );
}
