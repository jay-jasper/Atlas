// 剪辑台：上面是成片现在的样子，右边是能改的，下面是时间轴。改到哪都记着，录像本身不动。
import { accent, Act, Desk, DeskBar, fade, files as dialogs, inkOn, Nothing, openWindow, page, perform, program, type Running, say, selection, Symbol, toast, Toggle, tools } from "atlas-sdk";
import { cleanup, effect, Image, type JSX, keymap, PanResponder, resource, Scroll, signal, Text, untracked, View } from "nsh";
import { Device } from "../shared/Device";
import { nameOf, run } from "../shared/files";
import { PLAIN, type Style } from "../shared/style";
import { clock } from "../shared/Timeline";
import { reveal } from "./clips";
import { move, resize, room, stepOf, type Zoom } from "./cut";
import { made as saved } from "./recorder";

interface Edit {
  from: number;
  to: number;
  zooms: Zoom[];
  style: Style;
  /** 光标放大几倍，0.06 秒的平滑。 */
  cursor: number;
  smooth: number;
  ripple: boolean;
  keys: boolean;
}
interface Info {
  seconds: number;
  size: [number, number];
  clicks: number;
  keys: number;
  cursor: boolean;
  zooms: Zoom[];
  chapters: { at: number; title: string }[];
  edit: Partial<Edit>;
}
const TYPES = ["mp4", "mov", "m4v"];
const EDGE = 20;

/** 没给录像就看访达里选中的，再没有就让用户挑。 */
export function EditDesk(props: { given?: string }) {
  const file = signal(props.given ?? "");
  if (!props.given) void selection.read().then(({ files }) => file.set(file() || (files?.find((f) => TYPES.includes(f.split(".").at(-1)!.toLowerCase())) ?? "")), () => {});
  const pick = async () => file.set((await dialogs.pick({ types: TYPES }))[0] ?? file());
  return (
    <If when={file()} else={
      <Desk>
        <DeskBar clear title={say("剪辑台", "Editor")} />
        <Nothing symbol="film" title={say("选一段录像来剪", "Choose a recording to edit")} note={say("上次改到哪都还在，录像本身不会动", "Your last changes are kept, and the recording itself never changes")}>
          <View style={{ gap: 8, flexDirection: "row" }}>
            <Act strong title={say("选录像", "Choose a recording")} onPress={() => perform(pick)} />
            <Act title={say("打开录像库", "Open the library")} onPress={() => openWindow("studio")} />
          </View>
        </Nothing>
      </Desk>
    }>{(path) => <Editor file={path()} />}</If>
  );
}

function Editor(props: { file: string }) {
  const info = signal<Info | null>(null);
  const edit = signal<Edit | null>(null);
  const at = signal(0);
  const image = signal("");
  const problem = signal("");
  const busy = signal<number | null>(null);
  const out = signal("");
  const picked = signal<number | null>(null);
  const playing = signal<{ from: number; began: number } | null>(null);
  const can = resource(() => tools.can(["atlas.video/gif", "atlas.video/shrink"]).catch((): string[] => []));
  let helper: Running | undefined;
  let stop: (() => void) | undefined;
  let sent: Edit | null = null;
  let gone = false;

  /** 画好一张再要下一张，电脑慢就少画几张，时间不会拖后。 */
  const onward = () => {
    const now = playing();
    if (!now) return;
    const t = now.from + (Date.now() - now.began) / 1000;
    if (t >= edit()!.to) { playing.set(null); at.set(edit()!.to); } else at.set(t);
  };
  void (async () => {
    try {
      const found = await program.json<Info>("recedit", ["open", props.file], { seconds: 60 });
      const one = await program.start<{ image?: string; problem?: string }>("recedit", ["preview"], {
        message(m) {
          if (m.problem) { problem.set(m.problem); playing.set(null); return; }
          problem.set("");
          image.set(m.image!);
          onward();
        },
        end({ err }) { helper = undefined; playing.set(null); if (err.trim()) problem.set(err.trim()); },
      });
      if (gone) return void one.stop();
      helper = one;
      info.set(found);
      edit.set({ from: 0, to: found.seconds, zooms: found.zooms, style: { ...PLAIN, balance: false }, cursor: 1.4, smooth: 0.06, ripple: true, keys: false, ...found.edit });
      at.set(edit()!.from);
    } catch (error) {
      problem.set((error as Error).message);
    }
  })();
  effect(() => {
    const [now, t] = [edit(), at()];
    if (!helper || !now) return;
    // 只挪了时间，就不用重新打开录像
    void helper.send({ file: props.file, at: t, edit: now, same: sent === now });
    sent = now;
  });

  let saving: ReturnType<typeof setTimeout> | undefined;
  const store = () => {
    clearTimeout(saving);
    const now = untracked(edit);
    if (now && saving !== undefined) program.json("recedit", ["save", props.file], { input: JSON.stringify(now) }).catch((error: Error) => toast(error.message, true));
    saving = undefined;
  };
  const past = signal<Edit[]>([]);
  let changed = 0;
  const change = (next: Partial<Edit>) => {
    // 一直拖着的算一步
    if (Date.now() - changed > 500) past.update((all) => [...all.slice(-99), edit()!]);
    changed = Date.now();
    edit.set({ ...edit()!, ...next });
    out.set("");
    clearTimeout(saving);
    saving = setTimeout(store, 600);
  };
  const undo = () => {
    const old = past().at(-1);
    if (!old) return;
    past.update((all) => all.slice(0, -1));
    change(old);
    past.update((all) => all.slice(0, -1)); // 撤销本身不算一步
    changed = 0;
    picked.set(null);
  };
  cleanup(() => {
    gone = true;
    store();
    void helper?.stop();
    stop?.();
  });

  const seek = (t: number) => { playing.set(null); at.set(Math.min(Math.max(t, 0), info()!.seconds)); };
  const play = () => {
    if (playing()) return playing.set(null);
    const from = at() >= edit()!.to - 0.05 || at() < edit()!.from ? edit()!.from : at();
    playing.set({ from, began: Date.now() });
    at.set(from + 0.001); // 停在原地时也要有第一张
  };
  const add = () => {
    const slot = room(edit()!.zooms, at(), info()!.seconds);
    if (!slot) return toast(say("这一刻已经放大了", "It’s already zoomed in here"), true);
    const zooms = [...edit()!.zooms, { ...slot, x: 0.5, y: 0.5, scale: 1.8 }].sort((a, b) => a.from - b.from);
    change({ zooms });
    picked.set(zooms.findIndex((z) => z.from === slot.from));
  };
  const zoom = (n: number, next: Partial<Zoom> | null) => {
    change({ zooms: edit()!.zooms.flatMap((z, i) => (i !== n ? [z] : next ? [{ ...z, ...next }] : [])) });
    if (!next) picked.set(null);
  };
  const start = () => { if (at() < edit()!.to - 0.1) change({ from: at() }); };
  const finish = () => { if (at() > edit()!.from + 0.1) change({ to: at() }); };
  const go = async () => {
    if (busy() !== null || !edit()) return;
    playing.set(null);
    busy.set(0);
    const job = run("recedit", { files: [props.file], edit: edit() }, { step: (n) => busy.set(n) });
    stop = job.stop;
    try {
      const [one] = await job.done;
      if (one?.failed) throw new Error(one.failed);
      out.set(one?.out ?? "");
      saved.update((n) => n + 1);
      toast(say("成片存在录像旁边", "Saved next to the recording"));
    } catch (error) {
      toast((error as Error).message, true);
    }
    stop = undefined;
    busy.set(null);
  };
  const hand = (id: string) => perform(async () => {
    if (!(await tools.open(id, { files: [out()] }))) toast(say("没能打开那个工具", "Couldn’t open that tool"), true);
  });

  const quiet = { scope: "window", when: "notEditing", overFocused: "pointer" } as const;
  const keys: [string, () => void][] = [["space", play], ["z", add], ["[", start], ["]", finish], ["backspace", () => picked() !== null && zoom(picked()!, null)], ["escape", () => picked.set(null)], ["left", () => seek(at() - 0.1)], ["right", () => seek(at() + 0.1)], ["shift+left", () => seek(at() - 1)], ["shift+right", () => seek(at() + 1)]];
  for (const [key, does] of keys) keymap.bind(key, () => { if (edit()) does(); }, quiet);
  keymap.bind("mod+z", undo, { scope: "window", when: "notEditing" });
  keymap.bind("mod+enter", () => void go(), { scope: "window", when: "always" });

  return (
    <Desk>
      <DeskBar clear title={say("剪辑台", "Editor")} note={nameOf(props.file).replace(/\.\w+$/, "")}>
        <If when={busy() !== null} else={
          <>
            <If when={out()}>
              <Act title={say("在访达里显示", "Show in Finder")} onPress={() => perform(() => reveal(out()))} />
              <If when={can()?.includes("atlas.video/gif")}><Act title={say("转 GIF", "Make GIF")} onPress={() => hand("atlas.video/gif")} /></If>
              <If when={can()?.includes("atlas.video/shrink")}><Act title={say("压小", "Shrink")} onPress={() => hand("atlas.video/shrink")} /></If>
            </If>
            <Act bare title={say("撤销", "Undo")} symbol="arrow.uturn.backward" disabled={!past().length} onPress={undo} />
            <Act strong title={say("导出", "Export")} symbol="square.and.arrow.up" disabled={!edit()} onPress={() => void go()} />
          </>
        }>
          <View role="progressbar" accessibilityLabel={say("正在导出", "Exporting")} accessibilityValue={{ now: Math.floor((busy() ?? 0) * 100), min: 0, max: 100 }} style={{ width: 150, height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: page().selected }}>
            <View style={{ height: 6, width: `${(busy() ?? 0) * 100}%`, backgroundColor: accent() }} />
          </View>
          <Text style={{ width: 36, fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{`${Math.floor((busy() ?? 0) * 100)}%`}</Text>
          <Act title={say("取消", "Cancel")} onPress={() => stop?.()} />
        </If>
      </DeskBar>
      <If when={edit()} else={<If when={problem()}>{(why) => <Nothing symbol="exclamationmark.triangle" title={say("这段录像打不开", "Can’t open this recording")} note={why()} />}</If>}>
        {(now) => (
          <View style={{ flex: 1 }}>
            <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
              <View style={{ flex: 1, minWidth: 0, marginLeft: EDGE, borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: page().water }}>
                <If when={image()}>{(src) => <Image src={src()} fadeDuration={0} accessibilityLabel={say("成片现在的样子", "How it looks now")} style={{ width: "100%", height: "100%", objectFit: "contain" }} />}</If>
                <If when={problem()}><Text accessibilityLiveRegion="polite" style={{ position: "absolute", left: 16, right: 16, bottom: 12, fontSize: 13, textAlign: "center", color: page().text }}>{problem()}</Text></If>
              </View>
              <Scroll style={{ width: 292 }}>
                <View style={{ paddingHorizontal: EDGE, paddingBottom: 16, gap: 18 }}>
                  <If when={now().zooms[picked() ?? -1]} else={<Whole info={info()!} edit={now()} change={change} />}>
                    {(z) => <One zoom={z()} auto={info()!.zooms.find((a) => a.from < z().to && a.to > z().from)} change={(next) => zoom(picked()!, next)} close={() => picked.set(null)} />}
                  </If>
                </View>
              </Scroll>
            </View>
            <View style={{ paddingHorizontal: EDGE, paddingTop: 12, paddingBottom: 16, gap: 10 }}>
              <View style={{ height: 32, gap: 8, flexDirection: "row", alignItems: "center" }}>
                <Act strong={!playing()} title={playing() ? say("停下", "Pause") : say("播放", "Play")} symbol={playing() ? "pause.fill" : "play.fill"} onPress={play} />
                <Text style={{ minWidth: 112, fontSize: 13, fontVariant: ["tabular-nums"], color: page().text }}>{`${clock(at(), true)} / ${clock(info()!.seconds, true)}`}</Text>
                <Act title={say("从这里开始", "Start here")} onPress={start} />
                <Act title={say("到这里结束", "End here")} onPress={finish} />
                <Act title={say("在这里放大", "Zoom in here")} symbol="plus.magnifyingglass" onPress={add} />
                <View style={{ flex: 1 }} />
                <Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{say(`成片 ${clock(now().to - now().from)}，预览没有声音，导出的有`, `${clock(now().to - now().from)} long. The preview is silent, the export isn’t`)}</Text>
              </View>
              <Lanes info={info()!} edit={now()} at={at()} picked={picked()} seek={seek} change={change} pick={(n) => { picked.set(n); if (n !== null) seek(Math.min(now().zooms[n]!.from + 0.9, now().zooms[n]!.to)); }} />
            </View>
          </View>
        )}
      </If>
    </Desk>
  );
}

const Head = (props: { children: string }) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.children}</Text>;
function Line(props: { label: string; value: number; options: [number, string][]; onChange: (value: number) => void }) {
  return (
    <View style={{ minHeight: 30, gap: 12, flexDirection: "row", alignItems: "center" }}>
      <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{props.label}</Text>
      <Device label={props.label} value={String(props.value)} options={props.options.map(([v, title]) => ({ value: String(v), title }))} onChange={(v) => props.onChange(Number(v))} />
    </View>
  );
}
const BACKS: [string, string, string][] = [["auto", "从画面里取色", "From the picture"], ["#FFFFFF", "白", "White"], ["#1E1F22", "深灰", "Dark gray"], ["#8EC5FC,#5B7FDB", "天空", "Sky"], ["#F6D365,#F08A5D", "落日", "Sunset"], ["#A8E6CF,#3A9188", "湖水", "Lake"], ["#D9C2F0,#7A5BB5", "薰衣草", "Lavender"]];

/** 整段的样子。 */
function Whole(props: { info: Info; edit: Edit; change: (next: Partial<Edit>) => void }) {
  const style = (next: Partial<Style>) => props.change({ style: { ...props.edit.style, ...next } });
  return (
    <>
      <View style={{ gap: 10 }}>
        <Head>{say("背景", "Backdrop")}</Head>
        <View role="radiogroup" accessibilityLabel={say("背景", "Backdrop")} style={{ gap: 9, flexDirection: "row", flexWrap: "wrap" }}>
          <Each of={BACKS} key={(b) => b[0]}>
            {(b) => {
              const on = () => props.edit.style.back === b()[0];
              const [first, last] = b()[0].split(",");
              return (
                <View
                  role="radio" accessibilityLabel={say(b()[1], b()[2])} accessibilityState={{ checked: on() }} onPress={() => style({ back: b()[0] })}
                  style={{
                    width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: first === "auto" ? page().selected : first, backgroundImage: last ? `linear-gradient(135deg, ${first}, ${last})` : undefined,
                    boxShadow: on() ? `0 0 0 2px ${page().panel}, 0 0 0 4px ${accent()}` : `0 0 0 1px ${fade(page().text, 0.18)}`,
                  }}
                >
                  <If when={first === "auto"}><Symbol name="eyedropper" size={12} color={page().text} /></If>
                </View>
              );
            }}
          </Each>
        </View>
        <Line label={say("留白", "Padding")} value={props.edit.style.pad} options={[[0, say("没有", "None")], [0.04, say("窄", "Narrow")], [0.08, say("中", "Medium")], [0.15, say("宽", "Wide")]]} onChange={(pad) => style({ pad })} />
        <Line label={say("圆角", "Corners")} value={props.edit.style.radius} options={[[0, say("直角", "Square")], [0.015, say("小", "Small")], [0.035, say("大", "Large")]]} onChange={(radius) => style({ radius })} />
        <Line label={say("阴影", "Shadow")} value={props.edit.style.shadow} options={[[0, say("没有", "None")], [0.5, say("柔和", "Soft")], [1, say("明显", "Strong")]]} onChange={(shadow) => style({ shadow })} />
        <Line label={say("画面比例", "Shape")} value={props.edit.style.ratio} options={[[0, say("跟着录像", "As recorded")], [16 / 9, "16:9"], [4 / 3, "4:3"], [1, "1:1"], [3 / 4, "3:4"], [9 / 16, "9:16"]]} onChange={(ratio) => style({ ratio })} />
      </View>
      <If when={props.info.cursor || props.info.clicks > 0 || props.info.keys > 0}>
        <View style={{ gap: 8 }}>
          <Head>{say("光标和按键", "Pointer and keys")}</Head>
          <If when={props.info.cursor}><Line label={say("光标大小", "Pointer size")} value={props.edit.cursor} options={[[1, say("原来大小", "Actual")], [1.4, say("大一点", "Larger")], [2, say("很大", "Largest")]]} onChange={(cursor) => props.change({ cursor })} /></If>
          <If when={props.info.clicks > 0}><Toggle label={say("点击时画一圈波纹", "Ripple on clicks")} value={props.edit.ripple} onChange={(ripple) => props.change({ ripple })} /></If>
          <If when={props.info.keys > 0}><Toggle label={say("显示按过的快捷键", "Show shortcuts pressed")} value={props.edit.keys} onChange={(keys) => props.change({ keys })} /></If>
        </View>
      </If>
      <Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>
        {props.info.clicks ? say(`录像里点了 ${props.info.clicks} 次，点过的地方已经自动放大。在时间轴上点一段放大来改它`, `${props.info.clicks} clicks were recorded and zoomed in on. Click a zoom in the timeline to change it`) : say("在时间轴上点一段放大来改它", "Click a zoom in the timeline to change it")}
      </Text>
    </>
  );
}

const SPOTS: [string, string, number, number][] = [["正中", "Center", 0.5, 0.5], ["左上", "Top left", 0.25, 0.25], ["右上", "Top right", 0.75, 0.25], ["左下", "Bottom left", 0.25, 0.75], ["右下", "Bottom right", 0.75, 0.75]];
/** 选中的那段放大。 */
function One(props: { zoom: Zoom; auto?: Zoom; change: (next: Partial<Zoom> | null) => void; close: () => void }) {
  const spot = () => SPOTS.findIndex((s) => s[2] === props.zoom.x && s[3] === props.zoom.y);
  return (
    <View style={{ gap: 10 }}>
      <View style={{ height: 28, flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1 }}><Head>{say("这段放大", "This zoom")}</Head></View>
        <Act bare title={say("改整段的样子", "Back to the whole video")} symbol="xmark" onPress={props.close} />
      </View>
      <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{`${clock(props.zoom.from, true)} – ${clock(props.zoom.to, true)}`}</Text>
      <Line label={say("放大几倍", "How much")} value={props.zoom.scale} options={[1.4, 1.8, 2.4, 3].map((v) => [v, `${v}×`])} onChange={(scale) => props.change({ scale })} />
      <Line
        label={say("放大哪里", "Where")} value={spot()}
        options={[...(props.auto || spot() < 0 ? [[-1, say("点击的地方", "Where you clicked")] as [number, string]] : []), ...SPOTS.map((s, n): [number, string] => [n, say(s[0], s[1])])]}
        onChange={(n) => { const s = SPOTS[n]; if (s) props.change({ x: s[2], y: s[3] }); else if (props.auto) props.change({ x: props.auto.x, y: props.auto.y }); }}
      />
      <View style={{ flexDirection: "row" }}><Act title={say("去掉这段放大", "Remove this zoom")} symbol="trash" onPress={() => props.change(null)} /></View>
    </View>
  );
}

/** 按住拖。`grab` 记下开始时的样子，`move` 收到一共拖了多少点。 */
const dragged = (on: { grab: (x: number) => void; move: (dx: number) => void }) =>
  PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: ({ locationX }) => on.grab(locationX),
    onPanResponderMove: (_, { dx }) => on.move(dx),
  }).panHandlers;

/** 时间轴：刻度和章节、留下的一段、每段放大。空白处按住能看那一刻。 */
function Lanes(props: { info: Info; edit: Edit; at: number; picked: number | null; seek: (t: number) => void; change: (next: Partial<Edit>) => void; pick: (n: number | null) => void }) {
  const wide = signal(0);
  const length = () => props.info.seconds;
  const x = (t: number) => (t / length()) * wide();
  const span = (dx: number) => (wide() ? (dx / wide()) * length() : 0);
  const marks = () => { const step = stepOf(length(), wide()); return Array.from({ length: Math.floor(length() / step) + 1 }, (_, n) => n * step); };
  let began = 0;
  const scrub = dragged({ grab: (at) => { began = span(at); props.pick(null); props.seek(began); }, move: (dx) => props.seek(began + span(dx)) });
  let kept: [number, number] = [0, 0];
  const grab = () => void (kept = [props.edit.from, props.edit.to]);
  const head = dragged({ grab, move: (dx) => { const from = Math.min(Math.max(kept[0] + span(dx), 0), kept[1] - 0.1); props.change({ from }); props.seek(from); } });
  const tail = dragged({ grab, move: (dx) => { const to = Math.max(Math.min(kept[1] + span(dx), length()), kept[0] + 0.1); props.change({ to }); props.seek(to); } });
  const Handle = (one: { left: number; label: string; value: number; pan: object }) => (
    <View {...one.pan} role="adjustable" accessibilityLabel={one.label} accessibilityValue={{ now: one.value, min: 0, max: length(), text: clock(one.value, true) }} style={{ position: "absolute", left: one.left, top: 0, width: 14, height: 42, borderRadius: 5, alignItems: "center", justifyContent: "center", cursor: "ew-resize", backgroundColor: accent() }}>
      <View style={{ width: 2, height: 16, borderRadius: 1, backgroundColor: inkOn(accent()) }} />
    </View>
  );
  return (
    <View onLayout={({ bounds }) => wide.set(bounds.size.width)} style={{ height: 112 }}>
      <View {...scrub} style={{ position: "absolute", left: 0, right: 0, top: 0, height: 112 }}>
        <Each of={wide() ? marks() : []} key={(t) => t}>
          {(t) => <Text style={{ position: "absolute", left: x(t()) + 4, top: 2, fontSize: 11, fontVariant: ["tabular-nums"], pointerEvents: "none", color: page().sub }}>{x(t()) < wide() - 34 ? clock(t()) : ""}</Text>}
        </Each>
        <View style={{ position: "absolute", left: 0, right: 0, top: 22, height: 42, borderRadius: 8, pointerEvents: "none", backgroundColor: page().selected }} />
        <View style={{ position: "absolute", left: x(props.edit.from), width: Math.max(0, x(props.edit.to - props.edit.from)), top: 22, height: 42, borderRadius: 5, pointerEvents: "none", backgroundColor: fade(accent(), 0.32) }} />
        <View style={{ position: "absolute", left: 0, right: 0, top: 72, height: 34, borderRadius: 8, justifyContent: "center", pointerEvents: "none", backgroundColor: page().water }}>
          <If when={!props.edit.zooms.length}><Text style={{ paddingHorizontal: 12, fontSize: 12, color: page().sub }}>{say("放大的段落排在这里", "Zooms line up here")}</Text></If>
        </View>
      </View>
      <Each of={props.info.chapters} key="index">
        {(c) => (
          <View role="button" accessibilityLabel={say(`章节 ${c().title}，${clock(c().at)}`, `Chapter ${c().title}, ${clock(c().at)}`)} onPress={() => props.seek(c().at)} style={{ position: "absolute", left: x(c().at) - 9, top: 34, width: 18, height: 18, alignItems: "center", justifyContent: "center" }}>
            <Symbol name="bookmark.fill" size={11} color={page().text} />
          </View>
        )}
      </Each>
      <View style={{ position: "absolute", left: 0, right: 0, top: 22, height: 42, pointerEvents: "box-none" }}>
        <Handle left={x(props.edit.from)} label={say("开头", "Start")} value={props.edit.from} pan={head} />
        <Handle left={x(props.edit.to) - 14} label={say("结尾", "End")} value={props.edit.to} pan={tail} />
      </View>
      <Each of={props.edit.zooms} key="index">
        {(z, i) => {
          const on = () => props.picked === i();
          let old: Zoom = z();
          let far = false;
          const set = (next: Zoom) => props.change({ zooms: props.edit.zooms.map((one, n) => (n === i() ? next : one)) });
          const slide = dragged({ grab: () => { old = z(); far = false; props.pick(i()); }, move: (dx) => { if (!(far ||= Math.abs(dx) > 3)) return; const next = move(props.edit.zooms, i(), old, span(dx), length()); set(next); props.seek(Math.min(next.from + 0.9, next.to)); } });
          const pull = dragged({ grab: () => { old = z(); props.pick(i()); }, move: (dx) => set(resize(props.edit.zooms, i(), old, span(dx), length())) });
          return (
            <View style={{ position: "absolute", left: x(z().from), width: Math.max(14, x(z().to - z().from)), top: 75, height: 28, borderRadius: 7, overflow: "hidden", backgroundColor: on() ? accent() : fade(accent(), 0.4) }}>
              <View {...slide} role="button" accessibilityLabel={say(`放大 ${z().scale} 倍，${clock(z().from, true)} 到 ${clock(z().to, true)}`, `${z().scale}× zoom, ${clock(z().from, true)} to ${clock(z().to, true)}`)} accessibilityState={{ selected: on() }} onAccessibilityAction={() => props.pick(i())} style={{ flex: 1, paddingLeft: 8, justifyContent: "center" }}>
                <Text style={{ fontSize: 12, fontWeight: 600, numberOfLines: 1, pointerEvents: "none", color: on() ? inkOn(accent()) : page().text }}>{x(z().to - z().from) > 44 ? `${z().scale}×` : ""}</Text>
              </View>
              <View {...pull} accessibilityLabel={say("拖它改放大多久", "Drag to change how long it lasts")} style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: 8, cursor: "ew-resize", backgroundColor: fade(on() ? inkOn(accent()) : page().text, 0.25) }} />
            </View>
          );
        }}
      </Each>
      <View style={{ position: "absolute", left: Math.min(x(props.at), Math.max(0, wide() - 2)), top: 16, width: 2, height: 94, borderRadius: 1, pointerEvents: "none", backgroundColor: page().text }} />
    </View>
  );
}
