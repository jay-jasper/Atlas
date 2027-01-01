// 第一页：左边是你的屏幕和刚才在用的窗口，右边按键盘上的位置排着每个位置和你的键。点一下窗口就动，点键就改。
import { accent, Act, fade, type FrontWindow, page, perform, type Rect, say, SideHead } from "atlas-sdk";
import { cleanup, computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { allSaved } from "./Custom";
import { keyOf, MAP, refreshKeys, shownKey, titleOf, troubles, walk } from "./keys";
import { FRAMES, landing, previewOf, type Saved } from "./moves";
import { KeyChip, Monitor, Thumb, WRONG } from "./parts";
import type { Around } from "./Studio";
import { Gone } from "./undo";

const SIDE = 452;
/** 平时少用的，点开才列。 */
const MORE = [
  "sixth-1", "sixth-2", "sixth-3", "sixth-4", "sixth-5", "sixth-6", "fourth-1", "fourth-2", "fourth-3", "fourth-4", "comfortable", "height",
  "width", "move-left", "move-right", "move-up", "move-down",
];
/** 不改大小、只改一边的，画个大概。 */
const ROUGH: Record<string, Rect> = {
  height: [0.3, 0, 0.4, 1], width: [0, 0.3, 1, 0.4], "move-left": [0, 0.25, 0.45, 0.5], "move-right": [0.55, 0.25, 0.45, 0.5], "move-up": [0.27, 0, 0.45, 0.5], "move-down": [0.27, 0.5, 0.45, 0.5],
};
const HALVES = MAP.slice(0, 3);
const THIRDS = MAP.slice(3, 5);
const rowsOf = <T,>(all: T[]): T[][] => Array.from({ length: Math.ceil(all.length / 3) }, (_, i) => all.slice(i * 3, i * 3 + 3));
/** 应用的名字太长时，不能撑开。 */
const short = (name: string) => (name.length > 14 ? `${name.slice(0, 13)}…` : name);

export interface PlacesProps {
  around: Around;
  /** 正看着第几块屏。 */
  at: number;
  place: (saved: Saved, screen: number) => Promise<unknown>;
  /** 对刚才那个窗口运行一条命令。 */
  run: (command: string) => Promise<unknown>;
  /** 画一个新位置，或者改一个；`remove` 是直接问要不要删。 */
  draw: (own?: Saved, remove?: boolean) => void;
}

export function Places(props: PlacesProps) {
  void refreshKeys();
  const screen = () => props.around.screens[props.at]!;
  const behind = () => props.around.behind;
  const shown = () => (behind()?.screen === props.at ? behind() : null);
  const over = signal<string | null>(null);
  /** 用方向键走到的。打开时没有。 */
  const cursor = signal<string | null>(null);
  const more = signal(false);
  const own = (id: string) => allSaved().find((one) => one.id === id);
  const name = (id: string) => own(id)?.title ?? titleOf(id);
  /** 格子里写的。英文的四个角太长，图上已经看得出是四分之一。 */
  const brief = (id: string) => (/^(top|bottom)-/.test(id) ? name(id).replace(/ quarter$/, "") : name(id));
  const aim = () => over() ?? cursor();
  const shadow = computed((): Rect | null => {
    const id = aim();
    if (!id) return null;
    const mine = own(id);
    if (mine) return previewOf(mine, screen().area);
    return FRAMES[id] ?? (shown() ? landing(id, shown()!) : null);
  });
  const go = (id: string) => perform(async () => {
    if (!behind()) return;
    const mine = own(id);
    if (mine) await props.place(mine, props.at);
    else if (FRAMES[id]) await props.place({ id, title: "", frame: FRAMES[id]! }, props.at);
    else await props.run(id);
  });

  const rows = () => [...HALVES, ...THIRDS, ...rowsOf(allSaved().map((one) => one.id)), ...(more() ? rowsOf(MORE) : [])];
  const step = (way: Parameters<typeof walk>[2]) => () => {
    over.set(null);
    cursor.set(walk(rows(), cursor(), way));
  };
  effect(() => {
    // 正在录键、打字时不会来这里
    const here = { scope: "window" } as const;
    const off = [
      ...(["left", "right", "up", "down"] as const).map((way) => keymap.bind(way, step(way), { ...here, repeat: true })),
      keymap.bind("enter", () => { if (cursor()) void go(cursor()!); }, here),
      keymap.bind("escape", () => cursor.set(null), here),
      keymap.bind("mod+n", () => props.draw(), here),
      keymap.bind("mod+z", () => void perform(() => props.run("restore")), here),
      keymap.bind("mod+backspace", () => { const mine = own(cursor() ?? ""); if (mine) props.draw(mine, true); }, here),
    ];
    cleanup(() => off.forEach((stop) => stop()));
  });

  const Tile = (tile: { id: string; frame: Rect; own?: Saved }) => {
    const { id } = tile;
    const on = () => cursor() === id;
    return (
      <View onMouseEnter={() => over.set(id)} onMouseLeave={() => { if (over() === id) over.set(null); }} style={{ flex: 1, height: 74 }}>
        <View
          testID={`tile-${id}`}
          role="button"
          accessibilityLabel={name(id)}
          onPress={() => void go(id)}
          hoverStyle={{ backgroundColor: page().selected }}
          activeStyle={{ opacity: 0.7 }}
          style={{ flex: 1, padding: 9, gap: 9, borderRadius: 11, flexDirection: "row", backgroundColor: page().water, boxShadow: on() ? `0 0 0 2px ${accent()}` : `0 0 0 1px ${fade(page().text, 0.07)}` }}
        >
          <Thumb frame={tile.frame} screen={screen()} width={34} height={24} />
          <Text style={{ flex: 1, paddingTop: 1, fontSize: 12, lineHeight: 15, numberOfLines: 2, fontWeight: 500, color: page().text }}>{brief(id)}</Text>
        </View>
        <View style={{ position: "absolute", right: 7, bottom: 7, gap: 4, flexDirection: "row", alignItems: "center" }}>
          <If when={tile.own}>
            <View role="button" accessibilityLabel={say(`编辑“${name(id)}”`, `Edit ${name(id)}`)} onPress={() => props.draw(tile.own)} hoverStyle={{ backgroundColor: page().shore }} style={{ height: 20, paddingHorizontal: 7, borderRadius: 6, justifyContent: "center" }}>
              <Text style={{ fontSize: 11, color: page().sub }}>{say("编辑", "Edit")}</Text>
            </View>
          </If>
          <KeyChip small id={id} title={name(id)} />
        </View>
      </View>
    );
  };
  const Row = (row: { ids: string[] }) => (
    <View style={{ gap: 8, flexDirection: "row" }}>
      <Each of={row.ids}>{(id) => <Tile id={id()} frame={(FRAMES[id()] ?? ROUGH[id()])!} />}</Each>
      <Each of={Array.from({ length: 3 - row.ids.length }, (_, i) => i)}>{() => <View style={{ flex: 1 }} />}</Each>
    </View>
  );
  const hint = () => {
    const id = aim();
    // 正看着另一块屏时，图上没有它
    if (!id && behind() && !shown()) return say(`窗口位于屏幕 ${behind()!.screen + 1}，点击右侧的位置可移到此屏幕`, `It’s on display ${behind()!.screen + 1}. Click a tile to move it here`);
    if (!id) return behind() ? say("点击右侧的位置，窗口会立即移动", "Click a tile to move the window there") : say("仍可以更改快捷键", "You can still change shortcuts");
    return keyOf(id)?.problem ?? (shownKey(id) ? say(`快捷键 ${shownKey(id)}`, `Shortcut: ${shownKey(id)}`) : say("还没有快捷键，点击右下角录制", "No shortcut yet. Click the bottom-right corner to record one"));
  };

  return (
    <View style={{ flex: 1, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore }}>
      <View style={{ flex: 1, paddingHorizontal: 26, paddingTop: 22, paddingBottom: 20, gap: 18 }}>
        <Monitor screen={screen()} label={say("你的屏幕", "Your display")}>
          {(at, size) => (
            <>
              <Each of={props.around.others.filter((one) => one.screen === props.at)} key="index">
                {(one) => <View style={{ ...at(one().frame), borderRadius: 6, backgroundColor: fade(page().text, 0.07), borderWidth: 1, borderColor: fade(page().text, 0.09), pointerEvents: "none" }} />}
              </Each>
              <If when={shown()}>
                {(one) => {
                  const box = () => at(shareOf(one().bounds, screen().area));
                  return (
                    <View testID="shown" style={{ transitionProperty: "all", transitionDuration: 260, transitionTimingFunction: "ease-out", ...box(), overflow: "hidden", borderRadius: 7, backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.2)}, 0 6px 18px rgba(0, 0, 0, 0.18)`, pointerEvents: "none" }}>
                      <View style={{ height: 16, paddingHorizontal: 6, gap: 4, flexDirection: "row", alignItems: "center", backgroundColor: fade(page().text, 0.06) }}>
                        <Each of={[0, 1, 2]}>{() => <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: fade(page().text, 0.25) }} />}</Each>
                      </View>
                      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Text style={{ paddingHorizontal: 6, fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{one().name}</Text></View>
                    </View>
                  );
                }}
              </If>
              <If when={shadow()}>
                {(frame) => <View testID="shadow" style={{ transitionProperty: "all", transitionDuration: 180, transitionTimingFunction: "ease-out", ...at(frame()), padding: 3, pointerEvents: "none" }}><View style={{ flex: 1, borderRadius: 7, borderWidth: 2, borderColor: accent(), backgroundColor: fade(accent(), 0.3) }} /></View>}
              </If>
              <If when={!behind()}>
                <View style={{ position: "absolute", left: 0, top: 0, ...size(), padding: 20, gap: 6, alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
                  <Text style={{ fontSize: 15, fontWeight: 600, textAlign: "center", color: page().text }}>{say("后面没有其他窗口", "No other window behind this one")}</Text>
                  <Text style={{ fontSize: 13, textAlign: "center", color: page().sub }}>{say("打开一个应用后返回，即可在这里移动它的窗口", "Open an app, then come back to move its window from here")}</Text>
                </View>
              </If>
            </>
          )}
        </Monitor>
        <View style={{ gap: 12 }}>
          <View style={{ gap: 3 }}>
            <Text testID="aim" style={{ fontSize: 16, fontWeight: 600, numberOfLines: 1, color: page().text }}>{aim() ? name(aim()!) : behind() ? say(`正在移动“${short(behind()!.name)}”`, `Moving ${short(behind()!.name)}`) : say("当前没有可移动的窗口", "No window to move right now")}</Text>
            <Text style={{ fontSize: 13, numberOfLines: 1, fontFamily: shownKey(aim() ?? "") ? "system-ui" : undefined, color: keyOf(aim() ?? "")?.problem ? WRONG() : page().sub }}>{hint()}</Text>
          </View>
          <View role="toolbar" style={{ gap: 14, flexDirection: "row", flexWrap: "wrap" }}>
            <Each of={["restore", "center", ...(props.around.screens.length > 1 ? ["next-screen"] : [])]}>
              {(id) => (
                <View style={{ gap: 5, flexDirection: "row", alignItems: "center" }}>
                  <Act title={QUICK[id()]!()} disabled={!behind()} onPress={() => go(id())} />
                  <KeyChip id={id()} title={titleOf(id())} />
                </View>
              )}
            </Each>
          </View>
        </View>
      </View>

      <View style={{ width: SIDE, borderLeftWidth: 1, borderColor: page().shore }}>
        <Scroll style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 18, paddingTop: 16, paddingBottom: 24, gap: 8 }}>
            <If when={troubles().length}>
              <View role="alert" style={{ padding: 10, gap: 5, borderRadius: 10, backgroundColor: fade(WRONG(), 0.1) }}>
                <Each of={troubles().slice(0, 4)} key={(one) => one.id}>
                  {(one) => <Text style={{ fontSize: 12, lineHeight: 17, color: page().text }}>{say(`“${name(one().id) || one().title}”的快捷键不可用：${one().problem}`, `${name(one().id) || one().title}: ${one().problem}`)}</Text>}
                </Each>
              </View>
            </If>
            <Each of={HALVES} key={(row) => row[0]!}>{(row) => <Row ids={row()} />}</Each>
            <View style={{ height: 4 }} />
            <Each of={THIRDS} key={(row) => row[0]!}>{(row) => <Row ids={row()} />}</Each>
            <View style={{ marginHorizontal: -8 }}>
              <SideHead action={<Act symbol="plus" title={say("绘制新位置", "Draw new position")} onPress={() => props.draw()} />}>{say("自定", "Custom")}</SideHead>
            </View>
            <Gone />
            <If when={allSaved().length} else={<Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{say("没有需要的位置？可以自行绘制并设置快捷键。", "Nothing fits? Draw your own and give it a shortcut.")}</Text>}>
              <Each of={rowsOf(allSaved())} key="index">
                {(row) => (
                  <View style={{ gap: 8, flexDirection: "row" }}>
                    <Each of={row()} key={(one) => one.id}>{(one) => <Tile id={one().id} frame={previewOf(one(), screen().area)} own={one()} />}</Each>
                    <Each of={Array.from({ length: 3 - row().length }, (_, i) => i)}>{() => <View style={{ flex: 1 }} />}</Each>
                  </View>
                )}
              </Each>
            </If>
            <View style={{ marginTop: 8, flexDirection: "row" }}>
              <Act symbol={more() ? "chevron.up" : "chevron.down"} title={more() ? say("收起", "Show less") : say(`更多大小和动作（${MORE.length}）`, `More sizes and moves (${MORE.length})`)} onPress={() => more.set(!more())} />
            </View>
            <If when={more()}><Each of={rowsOf(MORE)} key={(row) => row[0]!}>{(row) => <Row ids={row()} />}</Each></If>
          </View>
        </Scroll>
      </View>
    </View>
  );
}
const shareOf = ([x, y, w, h]: Rect, [ax, ay, aw, ah]: Rect): Rect => [(x - ax) / aw, (y - ay) / ah, w / aw, h / ah];
const QUICK: Record<string, () => string> = { restore: () => say("恢复", "Restore"), center: () => say("居中", "Center"), "next-screen": () => say("移到下一个屏幕", "Next display") };
