// 布局工作台：像在制图桌上画图。中间是按真实比例画的屏幕，拖一块就是一个新位置；右边是全部位置的小图。
import { accent, Act, Desk, DeskBar, fade, type FrontWindow, inkOn, page, perform, type Rect, say, Segments, SideHead, toast } from "atlas-sdk";
import { Canvas, computed, keymap, PanResponder, resource, Scroll, signal, Text, untracked, View, type ViewStyle } from "nsh";
import { Input } from "nsh/base";
import { windowState } from "nsh/desktop";
import { parseKeys, showKeys } from "../shared/keys";
import manifest from "./atlas.json";
import { Feel } from "./Feel";
import { type Cells, drag, grab, type Group, groupOf, type Hold, same } from "./board";
import { allSaved, forget, keep, loadSaved } from "./Custom";
import { FRAMES, previewOf, type Saved } from "./moves";

/** 屏幕有多大，和大窗口后面那个窗口。 */
export interface Around {
  screens: FrontWindow["screens"];
  /** 用户在哪块屏。 */
  screen: number;
  behind: FrontWindow | null;
}
interface Entry {
  id: string;
  title: string;
  frame: Rect;
  keys?: string;
  own?: Saved;
}

const RULER = { left: 34, top: 28 };
const EDGE = 26;
const DRAWER = 356;
const MOST = 24;
/** 没有权限时不知道屏幕多大，先按这个画。 */
const PLAIN: FrontWindow["screens"][number] = { frame: [0, 0, 1440, 900], area: [0, 25, 1440, 875] };
const GROUPS: [Group, string, string][] = [["halves", "半屏", "Halves"], ["thirds", "三分", "Thirds"], ["quarters", "四分", "Quarters"], ["others", "其他", "Others"]];
const CURSORS: Record<string, ViewStyle["cursor"]> = { "0,0": "move", "-1,0": "ew-resize", "1,0": "ew-resize", "0,-1": "ns-resize", "0,1": "ns-resize", "-1,-1": "nwse-resize", "1,1": "nwse-resize", "1,-1": "nesw-resize", "-1,1": "nesw-resize" };
const HANDLES = [[0, 0], [0.5, 0], [1, 0], [0, 0.5], [1, 0.5], [0, 1], [0.5, 1], [1, 1]] as const;

const builtIn: Omit<Entry, "title">[] = manifest.commands.filter((one) => FRAMES[one.id]).map((one) => ({ id: one.id, frame: FRAMES[one.id]!, keys: "hotkey" in one ? one.hotkey : undefined }));
const titleOf = (id: string) => {
  const { zh, en } = manifest.commands.find((one) => one.id === id)!.title;
  return say(zh, en);
};
const keyText = (keys: string) => {
  const combo = parseKeys(keys);
  const text = combo ? showKeys(combo) : keys;
  return say(text, text);
};
const percent = (n: number) => `${+(n * 100).toFixed(1)}%`;

export function Studio(props: { /** 一打开就到“手感”。 */ feel?: boolean; look: () => Promise<Around | null>; place: (saved: Saved, screen: number) => Promise<void> }) {
  void loadSaved();
  const feel = signal(props.feel === true);
  // 切回来时，后面的窗口可能换了。工作台不在最前面时看不出谁在它后面，留着上次的
  const around = resource(() => (windowState()?.focused ? "front" : "away"), async (where): Promise<Around | null> => {
    const before = untracked(() => around()?.behind) ?? null;
    const now = await props.look().catch(() => null);
    return now && where === "away" ? { ...now, behind: before } : now;
  });
  const chosenScreen = signal<number | null>(null);
  const screens = () => (around()?.screens.length ? around()!.screens : [PLAIN]);
  const at = () => Math.min(chosenScreen() ?? around()?.screen ?? 0, screens().length - 1);
  const screen = () => screens()[at()]!;

  const cells = signal<Cells>([12, 6]);
  const picked = signal<string | null>(null);
  const frame = signal<Rect | null>(null);
  const name = signal("");
  const sure = signal(false);
  const own = computed((): Entry[] => allSaved().map((one) => ({ id: one.id, title: one.title, frame: previewOf(one, screen().area), own: one })));
  const entry = computed((): Entry | undefined => {
    const id = picked();
    const kept = own().find((one) => one.id === id) ?? builtIn.find((one) => one.id === id);
    return kept && { title: titleIn(kept), ...kept };
  });
  /** 能改完存回去的：自己做的。 */
  const mine = () => entry()?.own;
  const draft = () => frame() !== null && !entry();
  const dirty = () => {
    const one = entry();
    return !!one?.own && (name().trim() !== one.title || !same(frame()!, one.frame));
  };
  const show = (one: Entry | null) => {
    picked.set(one?.id ?? null);
    frame.set(one?.frame ?? null);
    name.set(one?.own ? one.title : "");
    sure.set(false);
  };
  /** 图上改了：自己按比例做的接着改，其他的从这里开始是一个新位置。 */
  const redraw = (next: Rect) => {
    if (frame() && same(next, frame()!)) return;
    if (entry() && !(entry()!.own && "frame" in entry()!.own!)) {
      picked.set(null);
      name.set("");
    }
    frame.set(next);
    sure.set(false);
  };
  const saved = (): Saved => {
    const old = mine();
    const title = name().trim();
    // 按点定大小的，只改名时不变成比例
    if (old && "size" in old) return { ...old, title };
    return { id: old?.id ?? `custom-${Date.now().toString(36)}`, title, frame: frame()! };
  };
  const save = async () => {
    if (!draft() && !dirty()) return;
    if (!name().trim()) return toast(say("先起个名字", "Give it a name first"), true);
    const next = saved();
    if (!(await keep(next, screen().area))) {
      return toast(
        allSaved().length >= 100
          ? say("最多存 100 个位置，先删掉几个", "You can keep 100 positions. Delete a few first")
          : say("没存成，再按一次试试，画好的还在", "Not saved. Try again; your drawing is still here"),
        true,
      );
    }
    picked.set(next.id);
    toast(say(`已存好“${next.title}”，在 Atlas 里能搜到`, `Saved “${next.title}”. You can search for it in Atlas`));
  };
  const remove = async () => {
    const one = entry()!;
    if (!(await forget(one.id))) return toast(say("没删成，再按一次试试", "Not deleted. Try again"), true);
    show(null);
  };
  const place = () => {
    const now = frame();
    if (!now || !around()?.behind) return;
    const old = mine();
    return props.place(old && "size" in old ? old : { id: entry()?.id ?? "studio", title: "", frame: now }, at());
  };

  const nudge = (dx: number, dy: number, resize: boolean) => () => {
    const [columns, rows] = cells();
    const now = frame();
    redraw(now ? drag(resize ? [dx ? 1 : 0, dy ? 1 : 0] : [0, 0], now, [0, 0], [dx / columns, dy / rows], cells()) : [0, 0, 1 / columns, 1 / rows]);
  };
  const steps = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] } as const;
  for (const [key, [dx, dy]] of Object.entries(steps)) {
    // 在名字框里，方向键还是移光标
    keymap.bind(key, nudge(dx, dy, false), { scope: "window", repeat: true });
    keymap.bind(`shift+${key}`, nudge(dx, dy, true), { scope: "window", repeat: true });
  }
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+s", () => void perform(save), here);
  keymap.bind("mod+enter", () => void perform(place), here);
  keymap.bind("escape", () => show(null), here);

  return (
    <Desk>
      <DeskBar clear title={say("布局工作台", "Layout studio")} note={feel() ? "" : around() === null ? say("屏幕先按 16:10 画。在“系统设置 › 隐私与安全性 › 辅助功能”里允许 Atlas，才能照真的画、才能放窗口", "Drawn at 16:10 for now. Allow Atlas in System Settings › Privacy & Security › Accessibility to use your real display") : ""}>
        <If when={screens().length > 1}>
          <Segments label={say("哪块屏幕", "Display")} value={String(at())} options={screens().map((_, i) => ({ value: String(i), title: say(`屏幕 ${i + 1}`, `Display ${i + 1}`) }))} onChange={(i) => chosenScreen.set(Number(i))} />
        </If>
        <If when={!feel()}>
        <Stepper unit={[say("列", "columns"), say("一列", "one column")]} value={cells()[0]} onChange={(n) => cells.set([n, cells()[1]])} />
        <Stepper unit={[say("行", "rows"), say("一行", "one row")]} value={cells()[1]} onChange={(n) => cells.set([cells()[0], n])} />
        </If>
        <Segments label={say("看哪一页", "Page")} value={feel() ? "feel" : "draw"} options={[{ value: "draw", title: say("位置", "Positions") }, { value: "feel", title: say("手感和设置", "Feel and settings") }]} onChange={(next) => feel.set(next === "feel")} />
      </DeskBar>
      <If when={!feel()} else={<Feel screen={screen()} />}>
      <View style={{ flex: 1, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore }}>
        <Board screen={screen()} cells={cells()} frame={frame()} title={entry()?.title ?? name()} onChange={redraw} onClear={() => show(null)} />
        <View style={{ width: DRAWER, borderLeftWidth: 1, borderColor: page().shore }}>
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: 12, paddingBottom: 18 }}>
              <SideHead>{say("自己做的", "Yours")}</SideHead>
              <If when={own().length} else={
                <View style={{ marginHorizontal: 10, marginTop: 4, padding: 14, borderRadius: 10, borderWidth: 1, borderStyle: "dashed", borderColor: fade(page().sub, 0.5) }}>
                  <Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{say("在屏幕图上拖一块，起个名字存下来，就会放在这里。", "Drag an area on the display, name it, and it’s kept here.")}</Text>
                </View>
              }>
                <Thumbs of={own()} screen={screen()} picked={picked()} pick={show} />
              </If>
              <Each of={GROUPS} key={([id]) => id}>
                {(group) => (
                  <>
                    <SideHead>{say(group()[1], group()[2])}</SideHead>
                    <Thumbs of={builtIn.filter((one) => groupOf(one.id) === group()[0]).map((one) => ({ ...one, title: titleOf(one.id) }))} screen={screen()} picked={picked()} pick={show} />
                  </>
                )}
              </Each>
            </View>
          </Scroll>
        </View>
      </View>

      <View style={{ height: 84, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore, backgroundColor: page().water }}>
        <If when={frame()} else={
          <View style={{ flex: 1, paddingHorizontal: 22, gap: 4, justifyContent: "center" }}>
            <Text style={{ fontSize: 14, fontWeight: 600, color: page().text }}>{say("在屏幕上拖出一块，就是一个新位置", "Drag out an area to make a new position")}</Text>
            <Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{say("也可以从右边点一个，看看它在哪。方向键挪一格，按住 ⇧ 改大小", "Or pick one on the right to see where it lands. Arrow keys move it, hold ⇧ to resize")}</Text>
          </View>
        }>
          {(now) => (
            <>
              <Box flex caption={draft() ? say("新位置的名字", "New position") : mine() ? say("名字", "Name") : say("Atlas 自带的位置", "Built-in position")}>
                <If when={draft() || mine()} else={<Text style={{ height: 28, lineHeight: 28, fontSize: 15, fontWeight: 600, numberOfLines: 1, color: page().text }}>{entry()?.title ?? ""}</Text>}>
                  <NameBox value={name()} onChange={name.set} onSubmit={() => void perform(save)} />
                </If>
              </Box>
              <Box width={176} caption={say("宽和高", "Size")}>
                <Text style={{ fontSize: 14, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{`${percent(now()[2])} × ${percent(now()[3])}`}</Text>
                <Text style={{ fontSize: 11, fontVariant: ["tabular-nums"], color: page().sub }}>{say(`${Math.round(now()[2] * screen().area[2])} × ${Math.round(now()[3] * screen().area[3])} 点`, `${Math.round(now()[2] * screen().area[2])} × ${Math.round(now()[3] * screen().area[3])} pt`)}</Text>
              </Box>
              <If when={!draft()}>
                <Box width={188} caption={entry()?.keys ? say("自带的快捷键", "Default shortcut") : say("快捷键", "Shortcut")}>
                  <If when={entry()?.keys}>{(keys) => <Text style={{ fontSize: 15, fontWeight: 600, letterSpacing: 1.5, color: page().text }}>{keyText(keys())}</Text>}</If>
                  <Text style={{ fontSize: 11, lineHeight: 15, numberOfLines: entry()?.keys ? 1 : 2, color: page().sub }}>{entry()?.keys ? say("在 Atlas 设置的“快捷键”里改", "Change it in Atlas settings") : say("没有自带的。在 Atlas 设置的“快捷键”里给它设一个", "None by default. Set one in Atlas settings")}</Text>
                </Box>
              </If>
              <View style={{ paddingHorizontal: 16, gap: 8, flexDirection: "row", alignItems: "center" }}>
                <If when={sure()} else={
                  <>
                    <If when={around()?.behind}>{(behind) => <Act title={say(`把“${short(behind().name)}”放过来`, `Move ${short(behind().name)} here`)} strong={!draft() && !dirty()} onPress={() => perform(place)} />}</If>
                    <If when={mine()}><Act title={say("删除", "Delete")} onPress={() => sure.set(true)} /></If>
                    <If when={draft() || dirty()}><Act strong title={draft() ? say("存成命令", "Save") : say("保存修改", "Save changes")} onPress={() => perform(save)} /></If>
                  </>
                }>
                  <Text style={{ maxWidth: 170, fontSize: 12, lineHeight: 16, numberOfLines: 2, color: page().text }}>{say("快捷键也会一起删掉", "Its shortcut goes too")}</Text>
                  <Act title={say("留着", "Keep")} onPress={() => sure.set(false)} />
                  <Act strong title={say("删掉", "Delete")} onPress={() => perform(remove)} />
                </If>
              </View>
            </>
          )}
        </If>
      </View>
      </If>
    </Desk>
  );
}
const titleIn = (one: Omit<Entry, "title"> & { title?: string }) => one.title ?? titleOf(one.id);
/** 应用的名字太长时，按钮不能撑开。 */
const short = (name: string) => (name.length > 12 ? `${name.slice(0, 11)}…` : name);

/** 图纸右下角那种标题栏的一格。 */
function Box(props: { caption: string; width?: number; flex?: boolean; children?: unknown }) {
  return (
    <View style={{ flex: props.flex ? 1 : undefined, minWidth: 0, width: props.width, paddingHorizontal: 16, gap: 3, justifyContent: "center", borderRightWidth: 1, borderColor: page().shore }}>
      <Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{props.caption}</Text>
      {props.children as never}
    </View>
  );
}

function NameBox(props: { value: string; onChange: (value: string) => void; onSubmit: () => void }) {
  const focused = signal(false);
  return (
    <Input
      autoCorrect={false}
      accessibilityLabel={say("名字", "Name")}
      placeholder={say("起个名字，例如“左边窄条”", "Name it, for example “Narrow left”")}
      maxLength={100}
      value={props.value}
      onChange={({ value }) => props.onChange(value)}
      onSubmit={props.onSubmit}
      onFocus={() => focused.set(true)}
      onBlur={() => focused.set(false)}
      style={{ height: 28, marginHorizontal: -8, paddingHorizontal: 8, borderRadius: 7, fontSize: 15, fontWeight: 600, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected, boxShadow: focused() ? `0 0 0 2px ${fade(accent(), 0.55)}` : "none" }}
    />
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
      {button("−", say(`少${props.unit[1]}`, `Remove ${props.unit[1]}`), -1)}
      <Text style={{ minWidth: 34, textAlign: "center", fontSize: 12, fontWeight: 500, fontVariant: ["tabular-nums"], color: page().text }}>{`${props.value} ${props.unit[0]}`}</Text>
      {button("+", say(`多${props.unit[1]}`, `Add ${props.unit[1]}`), 1)}
    </View>
  );
}

function Thumbs(props: { of: Entry[]; screen: FrontWindow["screens"][number]; picked: string | null; pick: (one: Entry) => void }) {
  // 竖着的屏幕也放得下
  const size = () => {
    const [, , w, h] = props.screen.area;
    const scale = Math.min(60 / w, 52 / h);
    return [w * scale, h * scale] as const;
  };
  return (
    <View role="listbox" style={{ flexDirection: "row", flexWrap: "wrap" }}>
      <Each of={props.of} key={(one) => one.id}>
        {(one) => {
          const on = () => props.picked === one().id;
          return (
            <View
              role="option"
              accessibilityLabel={one().title}
              accessibilityState={{ selected: on() }}
              onPress={() => props.pick(one())}
              hoverStyle={{ backgroundColor: page().selected }}
              style={{ width: (DRAWER - 25) / 4, paddingVertical: 8, gap: 6, borderRadius: 10, alignItems: "center", backgroundColor: on() ? fade(accent(), 0.16) : "transparent" }}
            >
              <View style={{ width: size()[0], height: size()[1], borderRadius: 5, borderWidth: 1, borderColor: on() ? accent() : fade(page().sub, 0.45), backgroundColor: page().water }}>
                <View style={{ position: "absolute", left: 2 + one().frame[0] * (size()[0] - 6), top: 2 + one().frame[1] * (size()[1] - 6), width: Math.max(2, one().frame[2] * (size()[0] - 6)), height: Math.max(2, one().frame[3] * (size()[1] - 6)), borderRadius: 2.5, backgroundColor: on() ? accent() : fade(accent(), 0.55) }} />
              </View>
              <Text style={{ paddingHorizontal: 1, fontSize: 11, lineHeight: 14, numberOfLines: 2, textAlign: "center", fontWeight: on() ? 600 : 400, color: page().text }}>{one().title}</Text>
            </View>
          );
        }}
      </Each>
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
        accessibilityLabel={say(`屏幕图，${props.cells[0]} 列 ${props.cells[1]} 行。用方向键挪，按住 ⇧ 改大小`, `Display, ${props.cells[0]} columns by ${props.cells[1]} rows. Arrow keys move the area, hold ⇧ to resize`)}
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
                accessibilityLabel={say(`离左边 ${percent(now()[0])}，离上边 ${percent(now()[1])}，宽 ${percent(now()[2])}，高 ${percent(now()[3])}`, `${percent(now()[0])} from the left, ${percent(now()[1])} from the top, ${percent(now()[2])} wide, ${percent(now()[3])} tall`)}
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
