// “布局”页：左边是存好的几套，中间按真实位置画出每个窗口，拖边改大小、拖到另一格上对调，下面起名、放回去；没放好的逐个写原因。
import { accent, Act, fade, page, perform, type Rect, say, saveSetting, Segments, setting, SideHead, Symbol, toast, Toggle, windows } from "atlas-sdk";
import { cleanup, effect, Image, keymap, PanResponder, resource, Scroll, signal, Text, untracked, View } from "nsh";
import { windowState } from "nsh/desktop";
import { type Cells, drag, grab, type Hold } from "./board";
import { allLayouts, current, forgetLayout, keepLayout, type Layout, layoutById, layoutsReady, nameFor, newId, reshape, restoreLayout, resultOf, sayDone, type Slot, swap } from "./sets";
import { Box, CURSORS, KeyChip, NameBox } from "./parts";
import { dropped, Gone } from "./undo";

type Display = { id: string; frame: Rect; area: Rect; gone?: boolean };
const SIDE = 276;
/** 拖边时落在多细的格子上。 */
const CELLS: Cells = [24, 12];

/** 有些屏幕现在没接着：按普通大小画在最右边，窗口还看得到。 */
function withGone(slots: Slot[], screens: Display[]): Display[] {
  const all = [...screens];
  for (const id of new Set(slots.map((s) => s.screen))) {
    if (screens.some((s) => s.id === id)) continue;
    const right = all.length ? Math.max(...all.map((s) => s.frame[0] + s.frame[2])) + 60 : 0;
    const top = all.length ? Math.min(...all.map((s) => s.frame[1])) : 0;
    all.push({ id, frame: [right, top, 1440, 900], area: [right, top + 25, 1440, 875], gone: true });
  }
  return all;
}

/** 几块屏幕和上面的窗口，缩到 `width × height` 里。窗口按从后往前画，最前面的在上面。 */
function Picture(props: { slots: Slot[]; screens: Display[]; width: number; height: number; icons?: Record<string, string>; picked?: number | null; missed?: number[]; pick?: (at: number | null) => void; /** 拖着改了。 */ change?: (next: Slot[]) => void }) {
  const big = () => props.pick !== undefined;
  const shown = () => withGone(props.slots, props.screens);
  const fit = () => {
    const all = shown();
    const [left, top] = [Math.min(...all.map((s) => s.frame[0])), Math.min(...all.map((s) => s.frame[1]))];
    const [w, h] = [Math.max(...all.map((s) => s.frame[0] + s.frame[2])) - left, Math.max(...all.map((s) => s.frame[1] + s.frame[3])) - top];
    const scale = Math.max(0.001, Math.min(props.width / w, props.height / h));
    return { left, top, scale, x: (props.width - w * scale) / 2, y: (props.height - h * scale) / 2 };
  };
  const put = ([x, y, w, h]: Rect) => {
    const f = fit();
    return { position: "absolute" as const, left: f.x + (x - f.left) * f.scale, top: f.y + (y - f.top) * f.scale, width: w * f.scale, height: h * f.scale };
  };
  const place = (slot: Slot) => {
    const [ax, ay, aw, ah] = shown().find((s) => s.id === slot.screen)!.area;
    const [x, y, w, h] = slot.frame;
    return put([ax + x * aw, ay + y * ah, w * aw, h * ah]);
  };
  // 选中的画在最上面：全屏大的窗口后面常常压着别的
  const order = () => props.slots.map((slot, at) => ({ slot, at })).reverse().sort((a, b) => Number(a.at === props.picked) - Number(b.at === props.picked));
  /** 正拖着整格走：哪一格、指针在哪、底下是哪一格。 */
  const carried = signal<{ at: number; x: number; y: number; onto: number | null } | null>(null);
  /** 图上这一点是哪一格，叠着的算最上面的。 */
  const slotAt = (x: number, y: number, but: number) =>
    order().reverse().find(({ slot, at }) => {
      const box = place(slot);
      return at !== but && x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height;
    })?.at ?? null;
  const grip = (at: number) => {
    let held: { hold: Exclude<Hold, "new">; start: Slot[]; from: [number, number]; moved: boolean } | null = null;
    const slot = () => props.slots[at]!;
    const board = () => {
      const [, , w, h] = shown().find((s) => s.id === slot().screen)!.area;
      return [w * fit().scale, h * fit().scale] as [number, number];
    };
    const holdAt = (x: number, y: number): Exclude<Hold, "new"> => {
      const [w, h] = board();
      const found = grab(slot().frame, [slot().frame[0] * w + x, slot().frame[1] * h + y], [w, h]);
      return found === "new" ? [0, 0] : found;
    };
    const next = (dx: number, dy: number) => {
      const [w, h] = board();
      return drag(held!.hold, held!.start[at]!.frame, [0, 0], [dx / w, dy / h], CELLS);
    };
    const pan = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: ({ locationX: x, locationY: y }) => void (held = { hold: holdAt(x, y), start: props.slots, from: [x, y], moved: false }),
      onPanResponderMove: (_, { dx, dy }) => {
        if (!held || (!held.moved && Math.hypot(dx, dy) < 4)) return;
        held.moved = true;
        if (held.hold[0] || held.hold[1]) return props.change?.(reshape(held.start, at, next(dx, dy)));
        const box = place(slot());
        const [x, y] = [box.left + held.from[0] + dx, box.top + held.from[1] + dy];
        carried.set({ at, x, y, onto: slotAt(x, y, at) });
      },
      onPanResponderRelease: (_, { dx, dy }) => {
        const was = held;
        const now = carried();
        if (!was) return;
        if (!was.moved) props.pick?.(at);
        // 拖到另一格上是对调，拖到空的地方是挪过去
        else if (now) props.change?.(now.onto !== null ? swap(was.start, at, now.onto) : was.start.map((one, i) => (i === at ? { ...one, frame: next(dx, dy) } : one)));
        held = null;
        carried.set(null);
      },
      onPanResponderTerminate: () => { held = null; carried.set(null); },
    });
    return { handlers: pan.panHandlers, cursor: (x: number, y: number) => CURSORS[String(holdAt(x, y))] };
  };
  return (
    <View role={big() ? "group" : undefined} accessibilityLabel={big() ? say("屏幕和窗口", "Displays and windows") : undefined} style={{ width: props.width, height: props.height }}>
      <Each of={shown()} key={(s) => s.id}>
        {(screen) => (
          <View onPress={big() ? () => props.pick!(null) : undefined} style={{ ...put(screen().frame), overflow: "hidden", borderRadius: big() ? 12 : 3, backgroundColor: page().shore, borderWidth: screen().gone ? 1 : 0, borderStyle: "dashed", borderColor: fade(page().sub, 0.6), boxShadow: big() && !screen().gone ? `0 0 0 ${shown().length > 1 ? 2 : 5}px ${fade(page().text, 0.78)}, 0 18px 40px rgba(0, 0, 0, 0.18)` : "none" }}>
            <If when={big()}><View style={{ height: Math.max(0, (screen().area[1] - screen().frame[1]) * fit().scale), backgroundColor: fade(page().text, 0.1) }} /></If>
            <If when={big() && screen().gone}><Text style={{ position: "absolute", left: 10, bottom: 8, fontSize: 11, color: page().sub }}>{say("此屏幕未连接", "This display isn’t connected")}</Text></If>
          </View>
        )}
      </Each>
      <Each of={order()} key={(one) => one.at}>
        {(one) => {
          const slot = () => one().slot;
          const on = () => props.picked === one().at;
          const at = () => place(slot());
          const label = () => (slot().app ? slot().name : say("任意窗口", "Any window"));
          const off = () => props.missed?.includes(one().at) === true;
          if (!big()) return <View style={{ ...at(), borderRadius: 2, backgroundColor: slot().app ? page().water : fade(accent(), 0.4), borderWidth: 0.5, borderColor: fade(page().text, 0.35) }} />;
          const { handlers, cursor } = grip(untracked(() => one().at));
          const pointer = signal(CURSORS["0,0"]);
          return (
            <View
              {...handlers}
              onMouseMove={(e) => pointer.set(cursor(e.position.x, e.position.y))}
              role="button"
              accessibilityLabel={`${label()}${slot().title && slot().app ? ` ${slot().title}` : ""}`}
              accessibilityState={{ selected: on() }}
              onPress={() => props.pick!(one().at)}
              hoverStyle={{ borderColor: accent() }}
              style={{ ...at(), cursor: pointer(), opacity: carried()?.at === one().at ? 0.5 : 1, overflow: "hidden", borderRadius: 8, borderWidth: on() || carried()?.onto === one().at ? 2 : 1, borderStyle: slot().app && !off() ? "solid" : "dashed", borderColor: on() || carried()?.onto === one().at ? accent() : fade(page().text, off() ? 0.55 : 0.26), backgroundColor: slot().app ? page().water : page().selected, boxShadow: "0 3px 12px rgba(0, 0, 0, 0.14)" }}
            >
              <View style={{ height: 22, paddingHorizontal: 7, gap: 4, flexDirection: "row", alignItems: "center", backgroundColor: on() ? fade(accent(), 0.2) : fade(page().text, 0.05) }}>
                <Each of={[0, 1, 2]}>{() => <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: fade(page().text, 0.22) }} />}</Each>
                <If when={slot().app && at().width > 110}><Text style={{ flex: 1, marginLeft: 3, fontSize: 11, numberOfLines: 1, color: page().sub }}>{slot().title}</Text></If>
              </View>
              <View style={{ flex: 1, padding: 4, gap: 4, alignItems: "center", justifyContent: "center" }}>
                <If when={slot().app && props.icons?.[slot().app]} else={<Symbol name={slot().app ? "macwindow" : "square.dashed"} size={22} color={page().sub} />}>{(icon) => <Image src={icon()} style={{ width: 36, height: 36 }} />}</If>
                <If when={at().height > 84 && at().width > 46}><Text style={{ maxWidth: Math.max(20, at().width - 12), fontSize: 12, fontWeight: 600, numberOfLines: 1, color: page().text }}>{label()}</Text></If>
              </View>
              <If when={off()}><View style={{ position: "absolute", right: 5, top: 4 }}><Symbol name="exclamationmark.triangle.fill" size={12} color={accent()} /></View></If>
            </View>
          );
        }}
      </Each>
      <If when={carried()}>
        {(now) => {
          const slot = () => props.slots[now().at];
          return (
            <View style={{ position: "absolute", left: now().x - 26, top: now().y - 26, width: 52, height: 52, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: page().water, boxShadow: `0 0 0 2px ${accent()}, 0 10px 24px rgba(0, 0, 0, 0.3)`, pointerEvents: "none" }}>
              <If when={slot()?.app && props.icons?.[slot()!.app]} else={<Symbol name="macwindow" size={20} color={page().text} />}>{(icon) => <Image src={icon()} style={{ width: 34, height: 34 }} />}</If>
            </View>
          );
        }}
      </If>
    </View>
  );
}

const same = (a: Slot[], b: Slot[]) => JSON.stringify(a) === JSON.stringify(b);

export function Layouts(props: { ignored: string[] }) {
  void layoutsReady();
  const now = resource(() => (windowState()?.focused ? "front" : "away"), () => current(props.ignored).catch(() => null));
  const screens = (): Display[] => (now()?.screens.length ? now()!.screens : [{ id: "", frame: [0, 0, 1440, 900], area: [0, 25, 1440, 875] }]);
  /** `null` 是正看着现在的窗口。 */
  const id = signal<string | null>(null);
  const kept = (): Layout | undefined => (id() === null ? undefined : layoutById(id()!));
  /** 改过、还没存的。 */
  const edited = signal<Slot[] | null>(null);
  const slots = () => edited() ?? kept()?.windows ?? now()?.slots ?? [];
  const name = signal("");
  const at = signal<number | null>(null);
  const picked = () => (at() === null ? undefined : slots()[at()!]);
  const sure = signal(false);
  const busy = signal(false);
  const dirty = () => {
    const old = kept();
    return !!old && (name().trim() !== old.title || (edited() !== null && !same(edited()!, old.windows)));
  };
  const result = () => (kept() && !dirty() ? resultOf(kept()!.id) : undefined);
  const icons = resource(() => [...new Set(slots().map((s) => s.app))].filter(Boolean).sort().join("\n"), (apps) => (apps ? windows.icons(apps.split("\n")) : Promise.resolve({} as Record<string, string>)).catch(() => ({}) as Record<string, string>));

  const show = (next: Layout | null) => {
    id.set(next?.id ?? null);
    name.set(next?.title ?? "");
    edited.set(null);
    at.set(null);
    sure.set(false);
  };
  const change = (next: Slot[]) => {
    edited.set(next);
    sure.set(false);
  };
  const save = async () => {
    const old = kept();
    if (old && !dirty()) return;
    const windows = slots();
    if (!windows.length) return toast(say("当前没有打开的窗口", "No windows are open"), true);
    const next: Layout = { id: old?.id ?? newId(), title: name().trim() || nameFor(windows) || say("我的布局", "My layout"), windows };
    if (!(await keepLayout(next))) return toast(say("未能保存，请重试。位置和布局最多共 100 个", "Couldn’t save. Try again. You can keep up to 100 positions and layouts in total"), true);
    show(next);
    toast(say(`已保存“${next.title}”，可在 Atlas 中搜索或设置快捷键`, `Saved “${next.title}”. Search for it in Atlas or give it a shortcut`));
  };
  const back = async () => {
    const one = kept();
    if (!one || busy()) return;
    busy.set(true);
    try {
      toast(sayDone(await restoreLayout(one, props.ignored)));
    } finally {
      busy.set(false);
    }
  };
  const retake = async () => {
    const fresh = await current(props.ignored);
    if (!fresh.slots.length) return toast(say("当前没有打开的窗口", "No windows are open"), true);
    at.set(null);
    change(fresh.slots);
  };
  const remove = async () => {
    const one = kept()!;
    if (!(await dropped(one.id, one.title, () => forgetLayout(one.id), () => keepLayout(one)))) return toast(say("未能删除，请重试", "Couldn’t delete it. Try again"), true);
    show(null);
  };
  const here = { when: "always", scope: "window" } as const;
  effect(() => {
    const off = [
      keymap.bind("mod+s", () => void perform(save), here),
      keymap.bind("mod+enter", () => void perform(back), here),
      keymap.bind("escape", () => (at() !== null ? at.set(null) : show(null)), here),
    ];
    cleanup(() => off.forEach((stop) => stop()));
  });

  const size = signal({ width: 600, height: 400 });
  return (
    <View style={{ flex: 1, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore }}>
      <View style={{ width: SIDE, borderRightWidth: 1, borderColor: page().shore }}>
        <Scroll style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 10, paddingBottom: 14, gap: 2 }}>
            <SideHead>{say("已保存的布局", "Saved layouts")}</SideHead>
            <Gone layouts />
            <If when={allLayouts().length} else={
              <View style={{ marginHorizontal: 8, marginTop: 4, padding: 14, borderRadius: 10, borderWidth: 1, borderStyle: "dashed", borderColor: fade(page().sub, 0.5) }}>
                <Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{say("排列好窗口后保存为布局。之后按一个快捷键即可恢复整套窗口，未打开的应用也会自动打开。", "Arrange your windows, then save them as a layout. One shortcut restores the whole set and opens apps that aren’t running.")}</Text>
              </View>
            }>
              <Each of={allLayouts()} key={(one) => one.id}>
                {(one) => {
                  const on = () => id() === one().id;
                  return (
                    <View role="button" accessibilityLabel={one().title} accessibilityState={{ selected: on() }} onPress={() => show(on() ? null : one())} hoverStyle={{ backgroundColor: page().selected }} style={{ padding: 8, gap: 11, borderRadius: 10, flexDirection: "row", alignItems: "center", backgroundColor: on() ? fade(accent(), 0.16) : "transparent" }}>
                      <Picture slots={one().windows} screens={screens().filter((s) => one().windows.some((w) => w.screen === s.id))} width={72} height={48} />
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text style={{ fontSize: 13, lineHeight: 17, fontWeight: 600, numberOfLines: 2, color: page().text }}>{one().title}</Text>
                        <Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{resultOf(one().id)?.missed.length ? say(`${one().windows.length} 个窗口，上次有 ${resultOf(one().id)!.missed.length} 个未能放置`, `Windows: ${one().windows.length}. Not placed last time: ${resultOf(one().id)!.missed.length}`) : say(`${one().windows.length} 个窗口`, one().windows.length === 1 ? "1 window" : `${one().windows.length} windows`)}</Text>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </If>
          </View>
        </Scroll>
        <View style={{ padding: 16, gap: 12, flexDirection: "row", alignItems: "flex-start", borderTopWidth: 1, borderColor: page().shore }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("连接或断开显示器后恢复窗口位置", "Restore windows when displays change")}</Text>
            <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("每种显示器组合分别记录，每 30 秒更新一次。重新连接后，窗口会恢复到原来的位置", "Saves window positions for each set of displays every 30 seconds, and restores them when you reconnect")}</Text>
          </View>
          <Toggle bare label={say("连接或断开显示器后恢复窗口位置", "Restore windows when displays change")} value={setting("displays") === true} onChange={(next) => void saveSetting("displays", next)} />
        </View>
      </View>

      <View style={{ flex: 1 }}>
        <View style={{ height: 40, paddingHorizontal: 20, flexDirection: "row", alignItems: "center" }}>
          <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>
            {kept() ? (dirty() ? say("有未保存的更改", "Unsaved changes") : slots().some((w) => !screens().some((s) => s.id === w.screen)) ? say("有一个屏幕未连接，其中的窗口会放到主屏幕", "One display isn’t connected. Its windows will go to the main one") : say("拖动边缘调整大小，拖到另一格上可互换，点击可更改为任意窗口或移除", "Drag an edge to resize, drop one onto another to swap, or click to change or remove it")) : edited() ? say("已更改，输入名称后保存。按 Esc 恢复为当前窗口", "Changed. Enter a name to save it, or press Esc to go back to your current windows") : say("当前桌面上的窗口。拖动边缘调整大小，拖到另一格上可互换", "The windows on your desktop now. Drag an edge to resize, or drop one onto another to swap")}
          </Text>
          <If when={kept()}><Act title={say("使用当前窗口", "Use current windows")} onPress={() => perform(retake)} /></If>
        </View>
        <View style={{ flex: 1, marginHorizontal: 28, marginTop: 10, marginBottom: 22 }} onLayout={({ bounds }) => size.set(bounds.size)}>
          <If when={slots().length || kept()} else={
            <View style={{ flex: 1, gap: 8, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ fontSize: 15, fontWeight: 600, color: page().text }}>{now.loading() ? say("正在读取窗口", "Reading your windows") : now() ? say("桌面上没有其他窗口", "No other windows on your desktop") : say("尚无法读取你的窗口", "Can’t read your windows yet")}</Text>
              <If when={!now.loading()}><Text style={{ maxWidth: 380, fontSize: 13, lineHeight: 19, textAlign: "center", color: page().sub }}>{now() ? say("打开几个应用并排列好，再返回这里", "Open some apps, arrange them, then come back") : say("先点击上方的“前往允许”，再返回这里", "Click Allow above, then come back")}</Text></If>
            </View>
          }>
            <Picture slots={slots()} screens={screens()} width={size().width} height={size().height} icons={icons() ?? {}} picked={at()} missed={result()?.missed.map((m) => m.at)} pick={(next) => at.set(next)} change={change} />
          </If>
        </View>

        <If when={slots().length > 1}>
          <View role="group" accessibilityLabel={say("此布局中的窗口", "Windows in this layout")} style={{ maxHeight: 74, overflow: "hidden", paddingHorizontal: 20, paddingBottom: 12, gap: 6, flexDirection: "row", flexWrap: "wrap", justifyContent: "center" }}>
            <Each of={slots()} key="index">
              {(slot, i) => <Act on={at() === i() || undefined} title={slot().app ? (slots().filter((w) => w.app === slot().app).length > 1 && slot().title ? `${slot().name} ${slot().title.slice(0, 14)}` : slot().name) : say("任意窗口", "Any window")} onPress={() => at.set(at() === i() ? null : i())} />}
            </Each>
          </View>
        </If>
        <If when={picked()} else={
          <If when={result()?.missed.length ? result() : undefined}>
            {(done) => (
              <View style={{ maxHeight: 132, borderTopWidth: 1, borderColor: page().shore }}>
                <Scroll>
                  <View style={{ paddingHorizontal: 20, paddingVertical: 10, gap: 6 }}>
                    <Text style={{ fontSize: 12, fontWeight: 600, color: page().text }}>{say(`已放置 ${done().moved} 个，以下 ${done().missed.length} 个未能放置`, `Placed: ${done().moved}. Not placed: ${done().missed.length}`)}</Text>
                    <Each of={done().missed} key={(m) => m.at}>
                      {(m) => (
                        <View style={{ gap: 10, flexDirection: "row", alignItems: "center" }}>
                          <Text style={{ width: 190, fontSize: 12, numberOfLines: 1, color: page().text }}>{m().slot.app ? `${m().slot.name}${m().slot.title ? `  ${m().slot.title}` : ""}` : say("任意窗口", "Any window")}</Text>
                          <Text style={{ flex: 1, fontSize: 12, numberOfLines: 2, color: page().sub }}>{m().why}</Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </Scroll>
              </View>
            )}
          </If>
        }>
          {(slot) => {
            const set = (next: Slot[]) => change(next);
            // 换成任意窗口以后还能换回来
            const was = () => (kept()?.windows ?? now()?.slots ?? []).find((w) => w.app && JSON.stringify(w.frame) === JSON.stringify(slot().frame) && w.screen === slot().screen);
            return (
              <View style={{ height: 52, paddingHorizontal: 20, gap: 12, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
                <Text style={{ flexShrink: 0, fontSize: 13, color: page().text }}>{slot().app || was() ? say("此格放置", "Place here") : say("此格放置任意窗口", "Place any window here")}</Text>
                <If when={slot().app || was()}><Segments
                  label={say("此格放置的窗口", "Window to place here")}
                  value={slot().app ? "app" : "any"}
                  options={[...(slot().app || was() ? [{ value: "app", title: (slot().app ? slot() : was()!).name }] : []), { value: "any", title: say("任意窗口", "Any window") }]}
                  onChange={(next) => set(slots().map((w, i) => (i !== at() ? w : next === "any" ? { ...w, app: "", name: "", title: "" } : { ...(was() ?? w) })))}
                /></If>
                <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{slot().app ? slot().title : say("恢复时，按从前到后的顺序使用其他窗口", "Takes your other windows, front to back")}</Text>
                <Act title={say("移除此格", "Remove")} onPress={() => { const n = at(); at.set(null); set(slots().filter((_, i) => i !== n)); }} />
              </View>
            );
          }}
        </If>

        <View style={{ height: 84, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore, backgroundColor: page().water }}>
          <Box flex caption={kept() ? say("名称", "Name") : say("布局名称", "Layout name")}>
            <NameBox hint={nameFor(slots()) || say("例如“写作”", "Such as “Writing”")} value={name()} onChange={name.set} onSubmit={() => void perform(save)} />
          </Box>
          <If when={kept()}>
            <Box width={172} caption={say("快捷键", "Shortcut")}><Each of={[id()!]}>{(one) => <View style={{ alignItems: "flex-start" }}><KeyChip id={one()} title={kept()!.title} /></View>}</Each></Box>
          </If>
          <View style={{ paddingHorizontal: 16, gap: 8, flexDirection: "row", alignItems: "center" }}>
            <If when={kept()} else={<Act strong title={say("存为布局", "Save as layout")} disabled={!slots().length} onPress={() => perform(save)} />}>
              <If when={sure()} else={
                <>
                  <Act title={say("删除", "Delete")} onPress={() => sure.set(true)} />
                  <If when={dirty()} else={<Act strong disabled={busy()} title={busy() ? say("正在恢复", "Restoring") : say("恢复", "Restore")} onPress={() => perform(back)} />}>
                    <Act title={say("放弃更改", "Discard changes")} onPress={() => show(kept()!)} />
                    <Act strong title={say("保存修改", "Save changes")} onPress={() => perform(save)} />
                  </If>
                </>
              }>
                <Text style={{ maxWidth: 170, fontSize: 12, lineHeight: 16, numberOfLines: 2, color: page().text }}>{say("快捷键会一并删除", "Its shortcut is deleted too")}</Text>
                <Act title={say("保留", "Keep")} onPress={() => sure.set(false)} />
                <Act strong title={say("删除", "Delete")} onPress={() => perform(remove)} />
              </If>
            </If>
          </View>
        </View>
      </View>
    </View>
  );
}
