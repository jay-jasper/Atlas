// 录像库，一间小放映室：上面是银幕和控制台，按一下就开始录；下面是一条胶片，一格一段录过的。
import { accent, Act, Desk, DeskBar, fade, inkOn, look, Nothing, page, perform, say, Segments, Symbol, toast, Toggle, tools } from "atlas-sdk";
import { cleanup, computed, effect, Image, keymap, List, type ListRef, type PressEvent, resource, signal, Text, untracked, View } from "nsh";
import { AlertDialog, Input } from "nsh/base";
import { currentWindow, Menu } from "nsh/desktop";
import { clock, sizeText } from "../shared/units";
import { type Clip, clips, cover, load, nameOf, play, putBack, rename, reveal, trash, trashed, whenOf } from "./clips";
import { change, choices, devices, live, made, need, options, start, stop, studio } from "./recorder";

const EDGE = 22;
const ROW = 104;
const FRAME = { width: 146, height: 84 };
const HOLES = [0, 1, 2, 3, 4];
/** 录什么。只在这个窗口里用，命令本来就分成两条。 */
const what = signal<"screen" | "area">("screen");

interface Deed {
  id: string;
  title: string;
  symbol: string;
  run: () => unknown;
}

export function Studio() {
  const picked = signal<string | null>(null);
  const naming = signal<string | null>(null);
  const failed = signal("");
  const can = resource(() => tools.can(["atlas.recedit/open", "atlas.gif/make", "atlas.vidsmall/shrink"]).catch((): string[] => []));
  let list: ListRef | undefined;

  const window = currentWindow();
  studio.window = window;
  cleanup(() => { studio.window = undefined; });
  const refresh = () => load().then(() => failed.set(""), (error: Error) => failed.set(error.message));
  effect(() => {
    made();
    untracked(() => void refresh());
  });
  window.on("focusChange", ({ focused }) => focused && void refresh());

  /** 正在录的那段还没写完，先不列出来。 */
  const all = computed(() => (clips() ?? []).filter((c) => c.path !== live()?.path));
  const chosen = () => all().find((c) => c.path === picked());

  const hand = async (id: string, clip: Clip) => {
    if (!(await tools.open(id, { files: [clip.path] }))) toast(say("没能打开那个工具", "Couldn’t open that tool"), true);
  };
  const drop = async (clip: Clip) => {
    const { action } = await AlertDialog.show({
      title: say(`把“${nameOf(clip.path)}”移到废纸篓？`, `Move “${nameOf(clip.path)}” to the Trash?`), description: say("移走以后还能放回来", "You can put it back afterwards"), closeOnEscape: true,
      actions: [{ id: "keep", label: say("取消", "Cancel"), role: "cancel" }, { id: "trash", label: say("移到废纸篓", "Move to Trash"), role: "destructive" }],
    });
    if (action !== "trash") return;
    picked.set(null);
    await trash(clip.path);
  };
  const deeds = (clip: Clip): Deed[] => {
    const other = (id: string, title: string, symbol: string) => (can()?.includes(id) ? [{ id, title, symbol, run: () => hand(id, clip) }] : []);
    return [
      { id: "play", title: say("播放", "Play"), symbol: "play.fill", run: () => play(clip.path) },
      ...other("atlas.recedit/open", say("编辑", "Edit"), "slider.horizontal.below.rectangle"),
      ...other("atlas.gif/make", say("转 GIF", "Make GIF"), "square.stack.3d.down.right"),
      ...other("atlas.vidsmall/shrink", say("压小", "Shrink"), "arrow.down.right.and.arrow.up.left"),
      { id: "rename", title: say("改名", "Rename"), symbol: "pencil", run: () => naming.set(clip.path) },
      { id: "reveal", title: say("在访达里显示", "Show in Finder"), symbol: "folder", run: () => reveal(clip.path) },
      { id: "trash", title: say("移到废纸篓", "Move to Trash"), symbol: "trash", run: () => drop(clip) },
    ];
  };
  const menu = (clip: Clip, at: { x: number; y: number }) =>
    void Menu.popup(deeds(clip).flatMap((d) => [...(d.id === "trash" ? [{ type: "separator" as const }] : []), { label: d.title, onSelect: () => void perform(d.run) }]), at);
  const press = (clip: Clip, event: PressEvent) => {
    if (naming() !== clip.path) naming.set(null);
    picked.set(clip.path);
    if (event.clickCount === 2) void perform(() => play(clip.path));
  };
  const save = async (clip: Clip, name: string) => {
    if (naming() !== clip.path) return; // 按 Esc 不改了，输入框收走时也会来这里
    naming.set(null);
    if (name.trim() === nameOf(clip.path)) return;
    const next = await rename(clip.path, name);
    if (picked() === clip.path) picked.set(next);
  };
  const step = (by: number) => {
    const at = all().findIndex((c) => c.path === picked());
    const next = all()[at < 0 ? 0 : at + by];
    if (!next) return;
    picked.set(next.path);
    list?.scrollToIndex({ index: all().indexOf(next), viewPosition: 0.5 });
  };

  const quiet = { scope: "window", when: "notEditing" } as const;
  const go = () => perform(() => start(what()));
  keymap.bind("mod+n", () => live() || void go(), { scope: "window", when: "always" });
  keymap.bind("escape", () => (naming() ? naming.set(null) : picked.set(null)), { scope: "window", when: "always" });
  keymap.bind("up", () => step(-1), { ...quiet, repeat: true });
  keymap.bind("down", () => step(1), { ...quiet, repeat: true });
  for (const [key, id] of [["space", "play"], ["enter", "play"], ["mod+r", "rename"], ["mod+shift+f", "reveal"], ["mod+backspace", "trash"]] as const) {
    keymap.bind(key, () => {
      const clip = chosen();
      if (clip) void perform(deeds(clip).find((d) => d.id === id)!.run);
    }, { ...quiet, overFocused: "pointer" });
  }

  return (
    <Desk>
      <DeskBar clear title={say("录像库", "Recording studio")} />
      <View style={{ paddingHorizontal: EDGE, paddingBottom: 8, gap: 18, flexDirection: "row" }}>
        <Screen go={go} />
        <Console />
      </View>
      <View style={{ height: 44, paddingHorizontal: EDGE, gap: 10, flexDirection: "row", alignItems: "center" }}>
        <Text role="header" style={{ fontSize: 15, fontWeight: 600, color: page().text }}>{say("录过的", "Recorded")}</Text>
        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{all().length ? say(`${all().length} 段，一共 ${sizeText(all().reduce((sum, c) => sum + c.size, 0))}`, `${all().length} clips, ${sizeText(all().reduce((sum, c) => sum + c.size, 0))} in total`) : ""}</Text>
        <If when={trashed().length}>
          <Text style={{ fontSize: 12, color: page().sub }}>{say("已移到废纸篓", "Moved to the Trash")}</Text>
          <Act title={say("放回来", "Put back")} symbol="arrow.uturn.backward" onPress={() => perform(putBack)} />
          <Act bare title={say("知道了", "Dismiss")} symbol="xmark" onPress={() => trashed.set([])} />
        </If>
      </View>
      <If when={all().length} else={
        <If when={failed()} else={<If when={clips()}><Nothing symbol="film" title={say("还没有胶片", "No film yet")} note={say("在上面选好录什么，按一下圆钮。录完的每一段都排在这里", "Set things up above and press the round button. Every recording lines up here")} /></If>}>
          {(why) => <Nothing symbol="exclamationmark.triangle" title={say("录像读不出来", "Couldn’t read the recordings")} note={why()}><Act title={say("再试一次", "Try again")} onPress={refresh} /></Nothing>}
        </If>
      }>
        <List ref={(node) => (list = node)} each={all()} keyExtractor={(clip) => clip.path} estimatedItemSize={ROW} role="listbox" contentStyle={{ paddingBottom: 18 }} style={{ flex: 1 }}>
          {(clip) => (
            <Strip
              clip={clip()} on={picked() === clip().path} naming={naming() === clip().path} deeds={deeds(clip())}
              press={(event) => press(clip(), event)} menu={(at) => { picked.set(clip().path); menu(clip(), at); }} save={(name) => perform(() => save(clip(), name))}
            />
          )}
        </List>
      </If>
    </Desk>
  );
}

/** 银幕：画出这次会录下什么，中间是开始的圆钮；录的时候是走着的时间。 */
function Screen(props: { go: () => void }) {
  const size = { width: 300, height: 184 };
  const now = signal(Date.now());
  effect(() => {
    if (!live() || live()!.held !== null) return;
    const timer = setInterval(() => now.set(Date.now()), 250);
    return () => clearInterval(timer);
  });
  const spent = () => { const on = live(); return on ? (on.held ?? Math.max(0, now() - on.since) / 1000) : 0; };
  const area = () => what() === "area";
  const taken = () => [
    ...(options().sound ? [{ symbol: "speaker.wave.2.fill", title: say("电脑的声音", "Computer audio") }] : []),
    ...(options().mic ? [{ symbol: "mic.fill", title: say("麦克风", "Microphone") }] : []),
    ...(options().camera ? [{ symbol: "person.crop.circle.fill", title: say("摄像头", "Camera") }] : []),
  ];
  return (
    <View style={{ flex: 1, height: 272, borderRadius: 20, gap: 14, alignItems: "center", justifyContent: "center", backgroundColor: page().water, backgroundImage: `radial-gradient(circle at 50% 0%, ${fade(accent(), 0.2)}, ${fade(accent(), 0)} 70%)` }}>
      <If when={live()} else={
        <>
          <View style={{ ...size, borderRadius: 12, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: page().panel, boxShadow: `0 0 0 1px ${fade(page().text, 0.16)}, 0 10px 26px rgba(0, 0, 0, 0.16)` }}>
            <View style={{ position: "absolute", left: 0, right: 0, top: 0, height: 11, backgroundColor: fade(page().text, 0.1) }} />
            <View style={{
              position: "absolute", left: area() ? 52 : 0, right: area() ? 52 : 0, top: area() ? 30 : 0, bottom: area() ? 26 : 0, borderRadius: area() ? 6 : 12,
              borderWidth: 2, borderStyle: area() ? "dashed" : "solid", borderColor: accent(), backgroundColor: fade(accent(), 0.12),
            }} />
            <View
              role="button"
              accessibilityLabel={area() ? say("框一块，开始录", "Pick an area and record") : say("录整块屏幕", "Record the whole screen")}
              onPress={props.go}
              hoverStyle={{ transform: [{ scale: 1.05 }] }}
              activeStyle={{ transform: [{ scale: 0.96 }] }}
              style={{ width: 68, height: 68, borderRadius: 34, alignItems: "center", justifyContent: "center", backgroundColor: accent(), boxShadow: `0 0 0 5px ${page().panel}, 0 0 0 7px ${accent()}`, transitionProperty: "transform", transitionDuration: 140 }}
            >
              <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: inkOn(accent()) }} />
            </View>
            <If when={options().camera}>
              <View style={{ position: "absolute", right: 12, bottom: 12, width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: page().water, boxShadow: `0 0 0 2px ${accent()}` }}><Symbol name="person.fill" size={17} color={accent()} /></View>
            </If>
          </View>
          <View style={{ height: 18, gap: 14, flexDirection: "row", alignItems: "center" }}>
            <Each of={taken()} key={(one) => one.symbol}>
              {(one) => <View style={{ gap: 5, flexDirection: "row", alignItems: "center" }}><Symbol name={one().symbol} size={11} color={accent()} /><Text style={{ fontSize: 12, color: page().sub }}>{one().title}</Text></View>}
            </Each>
            <If when={!taken().length}><Text style={{ fontSize: 12, color: page().sub }}>{say("只录画面，没有声音", "Picture only, no sound")}</Text></If>
          </View>
        </>
      }>
        {(on) => (
          <>
            <View style={{ gap: 7, flexDirection: "row", alignItems: "center" }}>
              <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: on().held === null ? accent() : page().sub }} />
              <Text style={{ fontSize: 13, fontWeight: 500, color: page().sub }}>{on().held === null ? say("正在录", "Recording") : say("暂停了", "Paused")}</Text>
            </View>
            <Text style={{ fontSize: 58, lineHeight: 66, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{clock(spent())}</Text>
            <View style={{ gap: 8, flexDirection: "row" }}>
              <Act strong title={say("停止", "Stop")} symbol="stop.fill" onPress={() => perform(stop)} />
              <Act title={on().held === null ? say("暂停", "Pause") : say("继续", "Resume")} symbol={on().held === null ? "pause.fill" : "play.fill"} onPress={() => perform(need("pause"))} />
              <Act title={say("记一个章节", "Add chapter")} symbol="bookmark" onPress={() => perform(need("mark"))} />
            </View>
          </>
        )}
      </If>
    </View>
  );
}

/** 控制台：和“录屏设置”是同一份。 */
function Console() {
  const found = resource(devices);
  const line = { minHeight: 32, gap: 12, flexDirection: "row", alignItems: "center" } as const;
  const Line = (props: { label: string; children: unknown }) => (
    <View style={line}>
      <Text style={{ flex: 1, minWidth: 74, fontSize: 13, numberOfLines: 1, color: page().text }}>{props.label}</Text>
      {props.children as never}
    </View>
  );
  return (
    // 录着的时候改不了这一段，先收起来
    <View style={{ pointerEvents: live() ? "none" : "auto", width: 330, height: 272, justifyContent: "space-between", opacity: live() ? 0.4 : 1 }}>
      <Line label={say("录什么", "Record")}>
        <Segments label={say("录什么", "Record")} value={what()} options={[{ value: "screen", title: say("整块屏幕", "Screen") }, { value: "area", title: say("框一块", "Area") }]} onChange={(v) => what.set(v)} />
      </Line>
      <Toggle label={say("录电脑的声音", "Record computer audio")} value={options().sound} onChange={(sound) => change({ sound })} />
      <Line label={say("麦克风", "Microphone")}>
        <Device label={say("麦克风", "Microphone")} value={options().mic} options={choices(found()?.mics, say("不录", "Off"), options().mic)} onChange={(mic) => change({ mic })} />
      </Line>
      <Line label={say("摄像头小窗", "Camera bubble")}>
        <Device label={say("摄像头小窗", "Camera bubble")} value={options().camera} options={choices(found()?.cameras, say("不要", "Off"), options().camera)} onChange={(camera) => change({ camera })} />
      </Line>
      <Line label={say("每秒几帧", "Frames per second")}>
        <Segments label={say("每秒几帧", "Frames per second")} value={String(options().fps)} options={["30", "60"].map((v) => ({ value: v, title: v }))} onChange={(fps) => change({ fps: Number(fps) })} />
      </Line>
      <Line label={say("开始前数几秒", "Countdown")}>
        <Segments label={say("开始前数几秒", "Countdown")} value={String(options().wait)} options={[{ value: "0", title: say("不数", "None") }, { value: "3", title: "3" }, { value: "5", title: "5" }]} onChange={(wait) => change({ wait: Number(wait) })} />
      </Line>
      <Line label={say("录完以后", "When finished")}>
        <Segments label={say("录完以后", "When finished")} value={options().after} options={[{ value: "edit", title: say("进编辑器", "Edit") }, { value: "file", title: say("直接存好", "Just save") }]} onChange={(after) => change({ after })} />
      </Line>
    </View>
  );
}

/** 选设备。设备名字常常很长，系统的选单会跟着变宽，冲出窗口；这里收住，点开还是全名。 */
function Device(props: { label: string; value: string; options: { value: string; title: string }[]; onChange: (value: string) => void }) {
  const title = () => props.options.find((o) => o.value === props.value)?.title ?? "";
  return (
    <View
      role="button"
      accessibilityLabel={`${props.label}，${title()}`}
      onPress={() => void Menu.popup(props.options.map((o) => ({ label: o.title, checked: o.value === props.value, onSelect: () => props.onChange(o.value) })))}
      style={{ maxWidth: 210, height: 28, paddingLeft: 12, paddingRight: 9, gap: 6, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: page().selected }}
    >
      <Text style={{ flexShrink: 1, fontSize: 12, fontWeight: 500, numberOfLines: 1, color: page().text }}>{title()}</Text>
      <Symbol name="chevron.up.chevron.down" size={9} color={page().sub} />
    </View>
  );
}

/** 胶片的一格：左边是带齿孔的画面，右边是名字和能做的事。 */
function Strip(props: { clip: Clip; on: boolean; naming: boolean; deeds: Deed[]; press: (event: PressEvent) => void; menu: (at: { x: number; y: number }) => void; save: (name: string) => void }) {
  const film = () => (look().dark ? page().water : page().text);
  const Holes = () => (
    <View style={{ width: 18, height: ROW, alignItems: "center", justifyContent: "space-around" }}>
      <Each of={HOLES}>{() => <View style={{ width: 8, height: 11, borderRadius: 2.5, backgroundColor: page().panel }} />}</Each>
    </View>
  );
  const facts = () => [whenOf(props.clip.at), sizeText(props.clip.size), ...(props.clip.width ? [`${props.clip.width} × ${props.clip.height}`] : [])];
  return (
    <View
      role="option"
      accessibilityLabel={`${nameOf(props.clip.path)}，${clock(props.clip.seconds)}`}
      accessibilityState={{ selected: props.on }}
      onPress={props.press}
      onContextMenu={({ pagePosition }) => props.menu(pagePosition)}
      style={{ height: ROW, paddingHorizontal: EDGE, gap: 10, flexDirection: "row", alignItems: "center" }}
    >
      <View style={{ height: ROW, flexDirection: "row", alignItems: "center", backgroundColor: film() }}>
        <Holes />
        <Each of={[props.clip]} key={(clip) => `${clip.at} ${clip.path}`}>{(clip) => <Frame clip={clip()} on={props.on} />}</Each>
        <Holes />
      </View>
      <View hoverStyle={props.on ? undefined : { backgroundColor: page().selected }} style={{ flex: 1, height: ROW - 12, paddingHorizontal: 14, gap: 5, borderRadius: 12, justifyContent: "center", backgroundColor: props.on ? page().water : "transparent" }}>
        <If when={props.naming} else={<Text style={{ fontSize: 14, fontWeight: 600, numberOfLines: 1, color: page().text }}>{nameOf(props.clip.path)}</Text>}>
          <Rename name={nameOf(props.clip.path)} save={props.save} />
        </If>
        <View style={{ gap: 14, flexDirection: "row" }}>
          <Each of={facts()} key="index">{(fact) => <Text style={{ fontSize: 12, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{fact()}</Text>}</Each>
        </View>
        <If when={props.on}>
          <View style={{ marginTop: 3, marginLeft: -2, gap: 6, flexDirection: "row" }}>
            <Each of={props.deeds.filter((d) => !["reveal", "trash"].includes(d.id))} key={(d) => d.id}>{(d) => <Act title={d().title} strong={d().id === "play"} symbol={d().id === "play" ? d().symbol : undefined} onPress={() => perform(d().run)} />}</Each>
            <View style={{ flex: 1 }} />
            <Each of={props.deeds.filter((d) => ["reveal", "trash"].includes(d.id))} key={(d) => d.id}>{(d) => <Act bare title={d().title} symbol={d().symbol} onPress={() => perform(d().run)} />}</Each>
          </View>
        </If>
      </View>
    </View>
  );
}
function Frame(props: { clip: Clip; on: boolean }) {
  const src = resource(() => cover(props.clip));
  return (
    <View style={{ ...FRAME, borderRadius: 4, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: page().shore, boxShadow: props.on ? `0 0 0 3px ${accent()}` : "none" }}>
      <If when={src()} else={<If when={src() === ""}><Symbol name="film" size={20} /></If>}>{(data) => <Image src={data()} fadeDuration={120} style={{ ...FRAME, objectFit: "cover" }} />}</If>
      <View style={{ position: "absolute", right: 5, bottom: 5, height: 18, paddingHorizontal: 6, borderRadius: 9, justifyContent: "center", backgroundColor: page().panel }}>
        <Text style={{ fontSize: 11, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{clock(props.clip.seconds)}</Text>
      </View>
    </View>
  );
}
function Rename(props: { name: string; save: (name: string) => void }) {
  const name = signal(props.name);
  return (
    <Input
      autoFocus selectTextOnFocus autoCorrect={false}
      accessibilityLabel={say("新名字", "New name")}
      value={name()} onChange={({ value }) => name.set(value)} onSubmit={() => props.save(name())} onBlur={() => props.save(name())}
      style={{ height: 26, marginLeft: -8, paddingHorizontal: 8, borderRadius: 7, fontSize: 14, fontWeight: 600, color: page().text, backgroundColor: page().land, boxShadow: `0 0 0 2px ${fade(accent(), 0.55)}` }}
    />
  );
}
