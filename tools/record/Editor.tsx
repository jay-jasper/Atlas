// 剪辑台：上面是成片现在的样子，右边是能改的，下面是时间轴。改到哪都记着，录像本身不动。
import { accent, Act, Desk, DeskBar, files as dialogs, Nothing, openWindow, page, perform, program, type Running, say, Segments, selection, toast, Toggle, tools } from "atlas-sdk";
import { cleanup, effect, Image, type JSX, keymap, resource, Scroll, signal, Text, untracked, View } from "nsh";
import { Slider, Tooltip } from "nsh/base";
import { Device } from "../shared/Device";
import { nameOf, run } from "../shared/files";
import { Backs, PLAIN, type Style } from "../shared/style";
import { clock } from "../shared/Timeline";
import { reveal } from "./clips";
import { carve, overlap, type Part, partAt, room, type Span, split, total, trim, type Zoom } from "./cut";
import { dragged, Lanes, type Pick } from "./Lanes";
import { type Box, faceAt, type FaceLook, faceMoved, faceSized, inFilm, type Layout, type Mask, moved, pulled, shown } from "./place";
import { made as saved } from "./recorder";

interface Edit {
  /** 留下的几段，每段快放几倍。 */
  parts: Part[];
  /** 成片的短边，0 是跟录像一样。 */
  size: number;
  zooms: Zoom[];
  style: Style;
  /** 光标放大几倍，0.06 秒的平滑。 */
  cursor: number;
  smooth: number;
  ripple: boolean;
  keys: boolean;
  face: FaceLook;
  masks: Mask[];
  /** 每路声音多大，1 是原来的。 */
  sound: Record<string, { loud: number; off: boolean }>;
}
interface Info {
  seconds: number;
  size: [number, number];
  clicks: number;
  keys: number;
  cursor: boolean;
  zooms: Zoom[];
  chapters: { at: number; title: string }[];
  /** 摄像头单独存了一轨。 */
  face: boolean;
  /** 有哪几路声音。 */
  sounds: string[];
  edit: Partial<Edit>;
}
const FACE: FaceLook = { show: true, spot: "", x: 0.5, y: 0.5, size: 0, shape: "", hides: [] };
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
        <Nothing symbol="film" title={say("选择要剪辑的录像", "Choose a recording to edit")} note={say("上次的修改都已保留，原录像不会更改", "Your last changes are kept, and the original recording never changes")}>
          <View style={{ gap: 8, flexDirection: "row" }}>
            <Act strong title={say("选择录像…", "Choose recording…")} onPress={() => perform(pick)} />
            <Act title={say("打开录像库", "Open recording studio")} onPress={() => openWindow("studio")} />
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
  const picked = signal<Pick | null>(null);
  /** 选中的是放大，就是第几段。 */
  const zoomed = () => (picked()?.kind === "zooms" ? picked()!.n : null);
  const playing = signal(false);
  const quiet = signal(false);
  const wide = signal(1);
  /** 时间轴底下垫的画面和声音，和没动静的几处。 */
  const strip = signal<{ image: string; still: [number, number][] }>({ image: "", still: [] });
  /** 预览的框有多大，成片又是多大：点画面时要算点在了哪。 */
  const box = signal({ width: 0, height: 0 });
  /** 停着的那一帧怎么摆：画面上的框照它画。 */
  const layout = signal<Layout | null>(null);
  const can = resource(() => tools.can(["atlas.video/gif", "atlas.video/shrink"]).catch((): string[] => []));
  let helper: Running | undefined;
  let stop: (() => void) | undefined;
  let sent: Edit | null = null;
  let going = false;
  let gone = false;

  void (async () => {
    try {
      const found = await program.json<Info>("recedit", ["open", props.file], { seconds: 60 });
      const one = await program.start<{ image?: string; at?: number; n?: number; layout?: Layout; over?: boolean; spot?: [number, number]; problem?: string }>("recedit", ["preview"], {
        message(m) {
          if (m.problem) { problem.set(m.problem); playing.set(false); return; }
          if (m.over) { at.set(m.at!); playing.set(false); return; }
          if (m.spot) { if (zoomed() !== null) zoom(zoomed()!, { x: m.spot[0], y: m.spot[1] }); return; }
          problem.set("");
          if (m.layout) layout.set(m.layout);
          // 放着的时候带号：收到了说一声，才给下一张。停下以后才到的不要
          if (m.n) { void helper?.send({ seen: m.n }); if (!playing()) return; at.set(m.at!); }
          image.set(m.image!);
        },
        end({ err }) { helper = undefined; playing.set(false); if (err.trim()) problem.set(err.trim()); },
      });
      if (gone) return void one.stop();
      helper = one;
      info.set(found);
      edit.set({ parts: [{ from: 0, to: found.seconds, speed: 1 }], size: 0, zooms: found.zooms, style: { ...PLAIN, balance: false }, cursor: 1.4, smooth: 0.06, ripple: true, keys: false, masks: [], sound: {}, ...found.edit, face: { ...FACE, ...found.edit.face } });
      at.set(edit()!.parts[0]!.from);
    } catch (error) {
      return void problem.set((error as Error).message);
    }
    // 长录像要画一会儿，不耽误先剪；画不出来也照样能剪
    strip.set(await program.json<{ image: string; still: [number, number][] }>("recedit", ["strip", props.file], { seconds: 180 }).catch(() => strip()));
  })();
  // 停着就要这一刻的一张；放着就从这里放，声音和画面都由那边走，这里只跟着报的时间
  effect(() => {
    const [now, on] = [edit(), playing()];
    const t = on ? untracked(at) : at();
    if (!helper || !now) return;
    // 只动了音量的，画面不用重画，放着的也不用从头来。`sent` 不改，下次照样把整份带上
    if (sent && sent !== now && on === going && (Object.keys(now) as (keyof Edit)[]).every((key) => key === "sound" || now[key] === sent![key])) return void helper.send({ sound: now.sound });
    going = on;
    void helper.send({ file: props.file, at: t, edit: now, same: sent === now, play: on, quiet: untracked(quiet) }); // 只挪了时间，就不用重新打开录像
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
  const later = signal<Edit[]>([]);
  let changed = 0;
  const change = (next: Partial<Edit>) => {
    // 一直拖着的算一步
    if (Date.now() - changed > 500) past.update((all) => [...all.slice(-99), edit()!]);
    changed = Date.now();
    later.set([]);
    put({ ...edit()!, ...next });
  };
  const put = (next: Edit) => {
    edit.set(next);
    out.set("");
    clearTimeout(saving);
    saving = setTimeout(store, 600);
  };
  const step = (from: typeof past, into: typeof past) => {
    const next = from().at(-1);
    if (!next) return;
    from.update((all) => all.slice(0, -1));
    into.update((all) => [...all, edit()!]);
    changed = 0;
    picked.set(null);
    put(next);
  };
  const undo = () => step(past, later);
  const redo = () => step(later, past);
  cleanup(() => {
    gone = true;
    store();
    void helper?.stop();
    stop?.();
  });

  const seek = (t: number) => { playing.set(false); at.set(Math.min(Math.max(t, 0), info()!.seconds)); };
  const play = () => {
    if (!playing() && at() >= edit()!.parts.at(-1)!.to - 0.05) at.set(edit()!.parts[0]!.from);
    playing.set(!playing());
  };
  const here = () => partAt(edit()!.parts, at());
  const cutHere = () => {
    const parts = split(edit()!.parts, at());
    if (parts) change({ parts }); else toast(say("无法在此处分割，请移开一点再试", "Can’t split here. Move a little and try again."), true);
  };
  const clip = (side: "from" | "to") => () => { const parts = trim(edit()!.parts, at(), side); if (parts) change({ parts }); };
  const drop = () => {
    const one = picked();
    if (one?.kind === "zooms") return zoom(one.n, null);
    if (one?.kind === "masks") return cover(one.n, null);
    if (one?.kind === "hides") return bare(one.n);
    const { parts } = edit()!;
    if (here() < 0) return;
    if (parts.length < 2) return toast(say("只有一个片段。请先按 B 分割出不需要的部分。", "There’s only one part. Press B to split off what you don’t want."), true);
    change({ parts: parts.filter((_, n) => n !== here()) });
  };
  const speed = (fast: number) => { if (here() >= 0) change({ parts: edit()!.parts.map((p, n) => (n === here() ? { ...p, speed: fast } : p)) }); };
  /** 还留着的停顿。 */
  const idle = () => strip().still.filter(([from, to]) => edit()!.parts.some((p) => overlap(p, { from, to })));
  const tighten = () => {
    const before = total(edit()!.parts);
    change({ parts: carve(edit()!.parts, idle()) });
    toast(say(`已缩短 ${clock(before - total(edit()!.parts), true)}，按 ⌘Z 撤销`, `${clock(before - total(edit()!.parts), true)} shorter. Press ⌘Z to undo.`));
  };
  const widen = (next: number) => wide.set(Math.min(Math.max(next, 1), 20));
  const mute = () => { quiet.set(!quiet()); void helper?.send({ quiet: quiet() }); };
  /** 成片画在预览框里的哪一块。 */
  const frame = () => {
    const now = layout();
    if (!now || !box().width) return null;
    const k = Math.min(box().width / now.size[0], box().height / now.size[1]);
    const [width, height] = [now.size[0] * k, now.size[1] * k];
    return { left: (box().width - width) / 2, top: (box().height - height) / 2, width, height };
  };
  /** 选中的遮挡、藏起摄像头的那段，没选中就没有。 */
  const veil = () => (picked()?.kind === "masks" ? (edit()!.masks[picked()!.n] ?? null) : null);
  const gap = () => (picked()?.kind === "hides" ? (edit()!.face.hides[picked()!.n] ?? null) : null);
  /** 画面上的框，放着的时候不画。 */
  const stage = () => (playing() ? null : frame());
  const spot = () => (info()!.face && edit()!.face.show && layout() ? faceAt(layout()!, edit()!.face) : null);
  /** 选中了一段放大，点画面上的哪里就放大到哪里。 */
  const aim = (x: number, y: number) => {
    const at0 = frame();
    if (zoomed() === null || !at0) return;
    const point = [(x - at0.left) / at0.width, (y - at0.top) / at0.height];
    if (point.every((v) => v >= 0 && v <= 1)) void helper?.send({ spot: point, at: at() });
  };
  const add = () => {
    const slot = room(edit()!.zooms, at(), info()!.seconds);
    if (!slot) return toast(say("此处已有放大效果", "There’s already a zoom here"), true);
    const zooms = [...edit()!.zooms, { ...slot, x: 0.5, y: 0.5, scale: 1.8 }].sort((a, b) => a.from - b.from);
    change({ zooms });
    picked.set({ kind: "zooms", n: zooms.findIndex((z) => z.from === slot.from) });
  };
  /** 从这一刻起遮住镜头正中的一块，三秒，再自己拖。 */
  const cloak = () => {
    const long = info()!.seconds;
    const from = Math.min(at(), Math.max(0, long - 0.5));
    const [cx, cy, scale] = layout()?.lens ?? [0.5, 0.5, 1];
    const [w, h] = [0.3 / scale, 0.16 / scale];
    playing.set(false);
    change({ masks: [...edit()!.masks, { from, to: Math.min(from + 3, long), x: cx - w / 2, y: cy - h / 2, w, h, fill: edit()!.masks.at(-1)?.fill ?? "blur" }] });
    picked.set({ kind: "masks", n: edit()!.masks.length - 1 });
  };
  const cover = (n: number, next: Partial<Mask> | null) => {
    change({ masks: edit()!.masks.flatMap((m, i) => (i !== n ? [m] : next ? [{ ...m, ...next }] : [])) });
    if (!next) picked.set(null);
  };
  const face = (next: Partial<FaceLook>) => change({ face: { ...edit()!.face, ...next } });
  /** 从这一刻起藏起摄像头。 */
  const hide = () => {
    if (!info()!.face || !edit()!.face.show) return;
    const slot = room(edit()!.face.hides, at(), info()!.seconds);
    if (!slot) return toast(say("摄像头在此处已隐藏", "The camera is already hidden here"), true);
    const hides = [...edit()!.face.hides, slot].sort((a, b) => a.from - b.from);
    face({ hides });
    picked.set({ kind: "hides", n: hides.indexOf(slot) });
  };
  const bare = (n: number) => { face({ hides: edit()!.face.hides.filter((_, i) => i !== n) }); picked.set(null); };
  const zoom = (n: number, next: Partial<Zoom> | null) => {
    change({ zooms: edit()!.zooms.flatMap((z, i) => (i !== n ? [z] : next ? [{ ...z, ...next }] : [])) });
    if (!next) picked.set(null);
  };
  const go = async () => {
    if (busy() !== null || !edit()) return;
    playing.set(false);
    busy.set(0);
    const job = run("recedit", { files: [props.file], edit: edit() }, { step: (n) => busy.set(n) });
    stop = job.stop;
    try {
      const [one] = await job.done;
      if (one?.failed) throw new Error(one.failed);
      out.set(one?.out ?? "");
      saved.update((n) => n + 1);
      toast(say("成片已保存在录像旁边", "Saved next to the recording"));
    } catch (error) {
      toast((error as Error).message, true);
    }
    stop = undefined;
    busy.set(null);
  };
  const hand = (id: string) => perform(async () => {
    if (!(await tools.open(id, { files: [out()] }))) toast(say("未能打开所选工具", "Couldn’t open the tool"), true);
  });

  const idly = { scope: "window", when: "notEditing", overFocused: "pointer" } as const;
  const keys: [string, () => void][] = [
    ["space", play], ["k", play], ["j", () => seek(at() - 5)], ["l", () => seek(at() + 5)], ["left", () => seek(at() - 0.1)], ["right", () => seek(at() + 0.1)], ["shift+left", () => seek(at() - 1)], ["shift+right", () => seek(at() + 1)],
    ["b", cutHere], ["q", clip("from")], ["w", clip("to")], ["backspace", drop], ["1", () => speed(1)], ["2", () => speed(2)], ["4", () => speed(4)],
    ["z", add], ["x", cloak], ["h", hide], ["escape", () => picked.set(null)], ["m", mute], ["mod+=", () => widen(wide() * 1.5)], ["mod+-", () => widen(wide() / 1.5)],
  ];
  for (const [key, does] of keys) keymap.bind(key, () => { if (edit()) does(); }, idly);
  keymap.bind("mod+z", undo, { scope: "window", when: "notEditing" });
  keymap.bind("mod+shift+z", redo, { scope: "window", when: "notEditing" });
  keymap.bind("mod+enter", () => void go(), { scope: "window", when: "always" });

  return (
    <Desk>
      <DeskBar clear title={say("剪辑台", "Editor")} note={nameOf(props.file).replace(/\.\w+$/, "")}>
        <If when={busy() !== null} else={
          <>
            <If when={out()}>
              <Act title={say("在访达中显示", "Show in Finder")} onPress={() => perform(() => reveal(out()))} />
              <If when={can()?.includes("atlas.video/gif")}><Act title={say("转为 GIF", "Make GIF")} onPress={() => hand("atlas.video/gif")} /></If>
              <If when={can()?.includes("atlas.video/shrink")}><Act title={say("压缩", "Compress")} onPress={() => hand("atlas.video/shrink")} /></If>
            </If>
            <Hint text="⌘Z"><Act bare title={say("撤销", "Undo")} symbol="arrow.uturn.backward" disabled={!past().length} onPress={undo} /></Hint>
            <Hint text="⇧⌘Z"><Act bare title={say("重做", "Redo")} symbol="arrow.uturn.forward" disabled={!later().length} onPress={redo} /></Hint>
            <Hint text="⌘↩"><Act strong title={say("导出", "Export")} symbol="square.and.arrow.up" disabled={!edit()} onPress={() => void go()} /></Hint>
          </>
        }>
          <View role="progressbar" accessibilityLabel={say("正在导出", "Exporting")} accessibilityValue={{ now: Math.floor((busy() ?? 0) * 100), min: 0, max: 100 }} style={{ width: 150, height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: page().selected }}>
            <View style={{ height: 6, width: `${(busy() ?? 0) * 100}%`, backgroundColor: accent() }} />
          </View>
          <Text style={{ width: 36, fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{`${Math.floor((busy() ?? 0) * 100)}%`}</Text>
          <Act title={say("取消", "Cancel")} onPress={() => stop?.()} />
        </If>
      </DeskBar>
      <If when={edit()} else={<If when={problem()}>{(why) => <Nothing symbol="exclamationmark.triangle" title={say("无法打开这段录像", "Couldn’t open this recording")} note={why()} />}</If>}>
        {(now) => (
          <View style={{ flex: 1 }}>
            <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
              <View style={{ flex: 1, minWidth: 0, marginLeft: EDGE, gap: 10 }}>
                <View style={{ height: 28, flexDirection: "row", justifyContent: "center" }}>
                  <Segments label={say("画面比例", "Aspect ratio")} value={String(now().style.ratio)} options={SHAPES.map(([v, title]) => ({ value: String(v), title: title || say("与录像相同", "As recorded") }))} onChange={(v) => change({ style: { ...now().style, ratio: Number(v) } })} />
                </View>
                <View onLayout={({ bounds }) => box.set(bounds.size)} onPress={({ position }) => aim(position.x, position.y)} style={{ flex: 1, minHeight: 0, borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center", cursor: zoomed() === null ? "auto" : "crosshair", backgroundColor: page().water }}>
                  <If when={image()}>{(src) => <Image src={src()} fadeDuration={0} accessibilityLabel={say("成片预览", "Preview of the finished video")} style={{ width: "100%", height: "100%", objectFit: "contain", pointerEvents: "none" }} />}</If>
                  <If when={stage()}>
                    {(at0) => (
                      <View style={{ position: "absolute", ...at0(), pointerEvents: "box-none" }}>
                        <If when={spot()}>{(place) => <FaceBox at={layout()!} box={place()} frame={at0()} change={face} />}</If>
                        <If when={veil()}>{(m) => <MaskBox at={layout()!} mask={m()} frame={at0()} change={(next) => cover(picked()!.n, next)} />}</If>
                      </View>
                    )}
                  </If>
                  <If when={problem()}><Text accessibilityLiveRegion="polite" style={{ position: "absolute", left: 16, right: 16, bottom: 12, fontSize: 13, textAlign: "center", color: page().text }}>{problem()}</Text></If>
                </View>
              </View>
              <Scroll style={{ width: 292 }}>
                <View style={{ paddingHorizontal: EDGE, paddingBottom: 16, gap: 18 }}>
                  <If when={now().zooms[zoomed() ?? -1]} else={
                    <If when={veil()} else={
                      <If when={gap()} else={<Whole info={info()!} edit={now()} change={change} face={face} hide={hide} />}>
                        {(h) => (
                          <Piece title={say("这一段隐藏了摄像头", "Camera hidden in this part")} span={h()} close={() => picked.set(null)} note={say("拖动时间轴上这一段的两端，调整起止时间", "Drag its ends in the timeline to change when it starts and ends")}>
                            <View style={{ flexDirection: "row" }}><Act title={say("重新显示", "Show again")} symbol="person.crop.circle" onPress={() => bare(picked()!.n)} /></View>
                          </Piece>
                        )}
                      </If>
                    }>
                      {(m) => <Cloak mask={m()} change={(next) => cover(picked()!.n, next)} close={() => picked.set(null)} />}
                    </If>
                  }>
                    {(z) => <One zoom={z()} auto={info()!.zooms.find((a) => a.from < z().to && a.to > z().from)} change={(next) => zoom(zoomed()!, next)} close={() => picked.set(null)} />}
                  </If>
                </View>
              </Scroll>
            </View>
            <View style={{ paddingHorizontal: EDGE, paddingTop: 12, paddingBottom: 16, gap: 10 }}>
              <View style={{ height: 32, gap: 8, flexDirection: "row", alignItems: "center" }}>
                <Hint text={say("空格", "Space")}><Act strong bare title={playing() ? say("暂停", "Pause") : say("播放", "Play")} symbol={playing() ? "pause.fill" : "play.fill"} onPress={play} /></Hint>
                <Hint text="M"><Act bare title={quiet() ? say("打开预览声音", "Unmute preview") : say("预览静音", "Mute preview")} symbol={quiet() ? "speaker.slash.fill" : "speaker.wave.2.fill"} onPress={mute} /></Hint>
                <Text style={{ minWidth: 104, fontSize: 13, fontVariant: ["tabular-nums"], color: page().text }}>{`${clock(at(), true)} / ${clock(info()!.seconds, true)}`}</Text>
                <Hint text="B"><Act title={say("分割", "Split")} symbol="scissors" onPress={cutHere} /></Hint>
                <Hint text="⌫"><Act bare title={picked() === null ? say("删除这一段", "Delete this part") : say("删除所选项", "Delete selection")} symbol="trash" disabled={picked() === null && (now().parts.length < 2 || here() < 0)} onPress={drop} /></Hint>
                <Hint text="1  2  4"><Device label={say("片段速度", "Part speed")} value={String(now().parts[here()]?.speed ?? 1)} options={[0.5, 1, 1.5, 2, 4, 8].map((v) => ({ value: String(v), title: `${v}×` }))} onChange={(v) => speed(Number(v))} /></Hint>
                <Hint text="Z"><Act title={say("放大", "Zoom")} symbol="plus.magnifyingglass" onPress={add} /></Hint>
                <Hint text="X"><Act title={say("遮挡", "Cover")} symbol="eye.slash" onPress={cloak} /></Hint>
                <View style={{ flex: 1 }} />
                <If when={idle().length}><Act title={say(`剪掉 ${idle().length} 处停顿`, `Cut ${idle().length} ${idle().length === 1 ? "pause" : "pauses"}`)} symbol="arrow.right.and.line.vertical.and.arrow.left" onPress={tighten} /></If>
                <Text style={{ fontSize: 12, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{say(`成片 ${clock(total(now().parts))}`, `${clock(total(now().parts))} long`)}</Text>
                <Hint text="⌘−"><Act bare title={say("缩小时间轴", "Zoom timeline out")} symbol="minus" disabled={wide() <= 1} onPress={() => widen(wide() / 1.5)} /></Hint>
                <Hint text="⌘+"><Act bare title={say("放大时间轴", "Zoom timeline in")} symbol="plus" onPress={() => widen(wide() * 1.5)} /></Hint>
              </View>
              <Lanes length={info()!.seconds} chapters={info()!.chapters} strip={strip().image} parts={now().parts} zooms={now().zooms} masks={now().masks} hides={info()!.face && now().face.show ? now().face.hides : []} at={at()} picked={picked()} wide={wide()} onWide={widen} seek={seek}
                change={({ hides, ...next }) => change(hides ? { ...next, face: { ...edit()!.face, hides } } : next)}
                pick={(one) => {
                  picked.set(one);
                  if (!one) return;
                  const span: Span = (one.kind === "hides" ? now().face.hides : now()[one.kind])[one.n]!;
                  // 已经停在里面就不挪；放大要等推近了才看得出来
                  if (one.kind === "zooms") seek(Math.min(span.from + 0.9, span.to)); else if (at() < span.from || at() >= span.to) seek(span.from);
                }}
              />
            </View>
          </View>
        )}
      </If>
    </Desk>
  );
}

/** 画面比例。0 是跟着录像。 */
const SHAPES: [number, string][] = [[0, ""], [16 / 9, "16:9"], [4 / 3, "4:3"], [1, "1:1"], [3 / 4, "3:4"], [9 / 16, "9:16"]];
/** 鼠标停着时写它的键。 */
const Hint = (props: { text: string; children: JSX.Element }) => (
  <View tooltip={<Tooltip style={{ paddingVertical: 5, paddingHorizontal: 9, borderRadius: 7, backgroundColor: page().water, boxShadow: "0 3px 12px rgba(0, 0, 0, 0.22)" }}><Text style={{ fontSize: 12, color: page().text }}>{props.text}</Text></Tooltip>}>{props.children}</View>
);
const Head = (props: { children: string }) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.children}</Text>;
const Row = (props: { label: string; children: JSX.Element }) => (
  <View style={{ minHeight: 30, gap: 12, flexDirection: "row", alignItems: "center" }}>
    <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{props.label}</Text>
    {props.children}
  </View>
);
function Line(props: { label: string; value: number; options: [number, string][]; onChange: (value: number) => void }) {
  return <Row label={props.label}><Device label={props.label} value={String(props.value)} options={props.options.map(([v, title]) => ({ value: String(v), title }))} onChange={(v) => props.onChange(Number(v))} /></Row>;
}

type Frame = { left: number; top: number; width: number; height: number };
const at = ([x, y, w, h]: Box, frame: Frame) => ({ position: "absolute", left: x * frame.width, top: y * frame.height, width: w * frame.width, height: h * frame.height }) as const;
/** 框上的把手：白点带一圈深色，压在什么画面上都看得见。 */
const DOT = { width: 12, height: 12, borderRadius: 6, backgroundColor: "#ffffff", boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.45), 0 1px 4px rgba(0, 0, 0, 0.4)" } as const;
/** 摄像头：拖着挪，拖右下角的点改大小。 */
function FaceBox(props: { at: Layout; box: Box; frame: Frame; change: (next: Partial<FaceLook>) => void }) {
  let old = props.box;
  const grab = () => { old = props.box; };
  const slide = dragged({ grab, move: (dx, dy) => props.change(faceMoved(old, dx / props.frame.width, dy / props.frame.height)) });
  /** 圆的，点要落在圆边上，不是外框的角上。 */
  const inset = () => (props.at.shape === "circle" ? props.box[2] * props.frame.width * 0.146 : 0) - 11;
  const pull = dragged({ grab, move: (dx) => props.change(faceSized(props.at, old, dx / props.frame.width)) });
  return (
    <View style={{ ...at(props.box, props.frame), pointerEvents: "box-none" }}>
      <View {...slide} role="button" accessibilityLabel={say("摄像头，拖动以移动", "Camera. Drag to move it")} hoverStyle={{ boxShadow: `0 0 0 2px ${accent()}` }} style={{ width: "100%", height: "100%", borderRadius: props.at.shape === "circle" ? 9999 : 10, cursor: "move" }} />
      <View {...pull} role="adjustable" accessibilityLabel={say("拖动以调整摄像头大小", "Drag to resize the camera")} style={{ position: "absolute", right: inset(), bottom: inset(), width: 22, height: 22, alignItems: "center", justifyContent: "center", cursor: "nwse-resize" }}><View style={DOT} /></View>
    </View>
  );
}
const CORNERS = ["tl", "tr", "bl", "br"] as const;
/** 选中的遮挡：框跟着录像里的东西走，放大时一起变大。 */
function MaskBox(props: { at: Layout; mask: Mask; frame: Frame; change: (next: Mask) => void }) {
  let old = props.mask;
  const grab = () => { old = props.mask; };
  const far = (dx: number, dy: number) => inFilm(props.at, dx / props.frame.width, dy / props.frame.height);
  const slide = dragged({ grab, move: (dx, dy) => props.change(moved(old, ...far(dx, dy))) });
  return (
    <View style={{ ...at(shown(props.at, [props.mask.x, props.mask.y, props.mask.w, props.mask.h]), props.frame), pointerEvents: "box-none" }}>
      <View {...slide} role="button" accessibilityLabel={say("遮挡区域，拖动以移动", "Covered area. Drag to move it")} style={{ width: "100%", height: "100%", cursor: "move", boxShadow: `0 0 0 1.5px ${accent()}, 0 0 0 2.5px rgba(0, 0, 0, 0.35)` }} />
      <Each of={CORNERS}>
        {(corner) => {
          const pull = dragged({ grab, move: (dx, dy) => props.change(pulled(old, corner(), ...far(dx, dy))) });
          return <View {...pull} accessibilityLabel={say("拖动以调整遮挡区域大小", "Drag to resize the covered area")} style={{ position: "absolute", [corner().endsWith("l") ? "left" : "right"]: -11, [corner().startsWith("t") ? "top" : "bottom"]: -11, width: 22, height: 22, alignItems: "center", justifyContent: "center", cursor: corner() === "tl" || corner() === "br" ? "nwse-resize" : "nesw-resize" }}><View style={DOT} /></View>;
        }}
      </Each>
    </View>
  );
}
/** 右边写选中的那一段。 */
function Piece(props: { title: string; span: Span; note: string; close: () => void; children: JSX.Element | JSX.Element[] }) {
  return (
    <View style={{ gap: 10 }}>
      <View style={{ height: 28, flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1 }}><Head>{props.title}</Head></View>
        <Act bare title={say("返回整体设置", "Back to video settings")} symbol="xmark" onPress={props.close} />
      </View>
      <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{`${clock(props.span.from, true)} – ${clock(props.span.to, true)}`}</Text>
      {props.children}
      <Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{props.note}</Text>
    </View>
  );
}
const INKS: [string, string, string][] = [["#1E1F22", "深灰", "Dark gray"], ["#FFFFFF", "白", "White"], ["#8A8F98", "灰", "Gray"], ["#E5484D", "红", "Red"], ["#F5C542", "黄", "Yellow"]];
/** 选中的那块遮挡。 */
function Cloak(props: { mask: Mask; change: (next: Partial<Mask> | null) => void; close: () => void }) {
  const solid = () => props.mask.fill !== "blur";
  return (
    <Piece title={say("遮挡区域", "Covered area")} span={props.mask} close={props.close} note={say("在画面上拖动方框可移动位置、调整大小；拖动时间轴上的两端可调整起止时间。导出后的视频无法恢复被遮挡的内容，原录像里仍然保留。", "Drag the box on the picture to move or resize it, and its ends in the timeline to change when it starts and ends. What’s covered can’t be recovered from the exported video, but it’s still in the original recording.")}>
      <View style={{ flexDirection: "row" }}>
        <Segments label={say("遮挡方式", "Style")} value={solid() ? "solid" : "blur"} options={[{ value: "blur", title: say("模糊", "Blur") }, { value: "solid", title: say("纯色", "Solid color") }]} onChange={(v) => props.change({ fill: v === "blur" ? "blur" : INKS[0]![0] })} />
      </View>
      <If when={solid()}>
        <View role="radiogroup" accessibilityLabel={say("颜色", "Color")} style={{ paddingVertical: 4, gap: 9, flexDirection: "row" }}>
          <Each of={INKS} key={(one) => one[0]}>
            {(one) => <View role="radio" accessibilityLabel={say(one()[1], one()[2])} accessibilityState={{ checked: props.mask.fill === one()[0] }} onPress={() => props.change({ fill: one()[0] })} style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: one()[0], boxShadow: props.mask.fill === one()[0] ? `0 0 0 2px ${page().panel}, 0 0 0 4px ${accent()}` : `0 0 0 1px ${page().sub}` }} />}
          </Each>
        </View>
      </If>
      <View style={{ flexDirection: "row" }}><Act title={say("移除遮挡", "Remove cover")} symbol="trash" onPress={() => props.change(null)} /></View>
    </Piece>
  );
}
const VOICES: Record<string, [string, string, string]> = { system: ["电脑的声音", "Computer audio", "speaker.wave.2.fill"], mic: ["麦克风", "Microphone", "mic.fill"], both: ["录像的声音", "Recorded sound", "speaker.wave.2.fill"] };
/** 一路声音：多大，和静音。 */
function Voice(props: { kind: string; value: { loud: number; off: boolean }; change: (next: { loud: number; off: boolean }) => void }) {
  const [zh, en, symbol] = VOICES[props.kind] ?? [`第 ${Number(props.kind) + 1} 路声音`, `Track ${Number(props.kind) + 1}`, "waveform"];
  const name = say(zh, en);
  const off = () => props.value.off;
  return (
    <View style={{ gap: 2 }}>
      <View style={{ height: 22, flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{name}</Text>
        <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{off() ? say("静音", "Muted") : `${Math.round(props.value.loud * 100)}%`}</Text>
      </View>
      <View style={{ height: 28, gap: 8, flexDirection: "row", alignItems: "center" }}>
        <Act bare title={off() ? say(`取消静音${name}`, `Unmute ${name.toLowerCase()}`) : say(`静音${name}`, `Mute ${name.toLowerCase()}`)} symbol={off() ? "speaker.slash.fill" : symbol} onPress={() => props.change({ ...props.value, off: !off() })} />
        <Slider
          accessibilityLabel={say(`${name}的音量`, `${name} volume`)} min={0} max={200} step={5} value={Math.round(props.value.loud * 100)}
          onChange={({ value }) => props.change({ loud: (value as number) / 100, off: false })}
          style={{ flex: 1, opacity: off() ? 0.4 : 1 }} trackStyle={{ height: 24, justifyContent: "center" }}
          indicatorStyle={{ height: 4, borderRadius: 2, backgroundColor: page().selected }} rangeStyle={{ borderRadius: 2, backgroundColor: accent() }}
          thumbStyle={{ width: 16, height: 16, borderRadius: 8, backgroundColor: "#ffffff", boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.18), 0 1px 3px rgba(0, 0, 0, 0.25)" }}
        />
      </View>
    </View>
  );
}

const WHERE: [FaceLook["spot"], string, string][] = [["", "录制时的位置", "As recorded"], ["tl", "左上角", "Top left"], ["tr", "右上角", "Top right"], ["bl", "左下角", "Bottom left"], ["br", "右下角", "Bottom right"]];
const BIG: [number, string, string][] = [[0, "录制时的大小", "As recorded"], [0.18, "小", "Small"], [0.28, "中", "Medium"], [0.42, "大", "Large"]];
/** 摄像头怎么放。 */
function FacePart(props: { face: FaceLook; change: (next: Partial<FaceLook>) => void; hide: () => void }) {
  const spots = () => [...(props.face.spot === "own" ? [{ value: "own", title: say("自定位置", "Custom position") }] : []), ...WHERE.map(([value, zh, en]) => ({ value: value as string, title: say(zh, en) }))];
  const sizes = () => [...(BIG.some(([v]) => v === props.face.size) ? [] : [{ value: String(props.face.size), title: say("自定大小", "Custom size") }]), ...BIG.map(([v, zh, en]) => ({ value: String(v), title: say(zh, en) }))];
  return (
    <View style={{ gap: 8 }}>
      <Toggle label={say("显示摄像头", "Show the camera")} value={props.face.show} onChange={(show) => props.change({ show })} />
      <If when={props.face.show}>
        <Row label={say("位置", "Position")}><Device label={say("位置", "Position")} value={props.face.spot} options={spots()} onChange={(spot) => props.change({ spot: spot as FaceLook["spot"] })} /></Row>
        <Row label={say("大小", "Size")}><Device label={say("大小", "Size")} value={String(props.face.size)} options={sizes()} onChange={(size) => props.change({ size: Number(size) })} /></Row>
        <Row label={say("形状", "Shape")}><Device label={say("形状", "Shape")} value={props.face.shape} options={[["", "录制时的形状", "As recorded"], ["circle", "圆形", "Circle"], ["square", "方形", "Square"], ["wide", "长方形", "Wide"]].map(([value, zh, en]) => ({ value: value!, title: say(zh!, en!) }))} onChange={(shape) => props.change({ shape: shape as FaceLook["shape"] })} /></Row>
        <View style={{ flexDirection: "row" }}><Hint text="H"><Act title={say("从此处起隐藏一段", "Hide from here for a while")} symbol="person.crop.circle.badge.xmark" onPress={props.hide} /></Hint></View>
      </If>
    </View>
  );
}

/** 整段的样子。 */
function Whole(props: { info: Info; edit: Edit; change: (next: Partial<Edit>) => void; face: (next: Partial<FaceLook>) => void; hide: () => void }) {
  const style = (next: Partial<Style>) => props.change({ style: { ...props.edit.style, ...next } });
  /** 关掉只去掉自动来的，自己加的留着；打开时不压住自己加的。 */
  const auto = (on: boolean) => {
    const { zooms } = props.edit;
    const found = props.info.zooms;
    props.change({ zooms: on ? [...zooms, ...found.filter((a) => !zooms.some((z) => overlap(a, z)))].sort((a, b) => a.from - b.from) : zooms.filter((z) => !found.some((a) => overlap(a, z))) });
  };
  return (
    <>
      <If when={props.info.face}><FacePart face={props.edit.face} change={props.face} hide={props.hide} /></If>
      <View style={{ gap: 10 }}>
        <Head>{say("背景", "Backdrop")}</Head>
        <Backs value={props.edit.style.back} onChange={(back) => style({ back })} />
        <Line label={say("留白", "Padding")} value={props.edit.style.pad} options={[[0, say("无", "None")], [0.04, say("窄", "Narrow")], [0.08, say("中", "Medium")], [0.15, say("宽", "Wide")]]} onChange={(pad) => style({ pad })} />
        <Line label={say("圆角", "Corners")} value={props.edit.style.radius} options={[[0, say("直角", "Square")], [0.015, say("小", "Small")], [0.035, say("大", "Large")]]} onChange={(radius) => style({ radius })} />
        <Line label={say("阴影", "Shadow")} value={props.edit.style.shadow} options={[[0, say("无", "None")], [0.5, say("柔和", "Soft")], [1, say("明显", "Strong")]]} onChange={(shadow) => style({ shadow })} />
        <Line label={say("导出尺寸", "Export size")} value={props.edit.size} options={[[0, say("与录像相同", "As recorded")], [1080, "1080p"], [720, "720p"]]} onChange={(size) => props.change({ size })} />
      </View>
      <If when={props.info.sounds.length}>
        <View style={{ gap: 8 }}>
          <Head>{say("声音", "Sound")}</Head>
          <Each of={props.info.sounds} key={(kind) => kind}>
            {(kind) => <Voice kind={kind()} value={props.edit.sound[kind()] ?? { loud: 1, off: false }} change={(next) => props.change({ sound: { ...props.edit.sound, [kind()]: next } })} />}
          </Each>
        </View>
      </If>
      <If when={props.info.cursor || props.info.clicks > 0 || props.info.keys > 0}>
        <View style={{ gap: 8 }}>
          <Head>{say("光标和按键", "Pointer and keys")}</Head>
          <If when={props.info.cursor}><Line label={say("光标大小", "Pointer size")} value={props.edit.cursor} options={[[1, say("原始大小", "Original")], [1.4, say("较大", "Larger")], [2, say("最大", "Largest")]]} onChange={(cursor) => props.change({ cursor })} /></If>
          <If when={props.info.clicks > 0}><Toggle label={say("点击时显示波纹", "Show a ripple on clicks")} value={props.edit.ripple} onChange={(ripple) => props.change({ ripple })} /></If>
          <If when={props.info.keys > 0}><Toggle label={say("显示按下的快捷键", "Show shortcuts pressed")} value={props.edit.keys} onChange={(keys) => props.change({ keys })} /></If>
        </View>
      </If>
      <View style={{ gap: 8 }}>
        <Head>{say("放大", "Zooms")}</Head>
        <If when={props.info.zooms.length}><Toggle label={say("自动放大点击过的位置", "Zoom in where you clicked")} value={props.edit.zooms.some((z) => props.info.zooms.some((a) => overlap(a, z)))} onChange={auto} /></If>
        <Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{say("点击时间轴上的放大片段，可更改倍数和位置", "Click a zoom in the timeline to change its amount and position")}</Text>
      </View>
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
        <View style={{ flex: 1 }}><Head>{say("放大片段", "Zoom")}</Head></View>
        <Act bare title={say("返回整体设置", "Back to video settings")} symbol="xmark" onPress={props.close} />
      </View>
      <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{`${clock(props.zoom.from, true)} – ${clock(props.zoom.to, true)}`}</Text>
      <Line label={say("放大倍数", "Zoom amount")} value={props.zoom.scale} options={[1.4, 1.8, 2.4, 3].map((v) => [v, `${v}×`])} onChange={(scale) => props.change({ scale })} />
      <Line
        label={say("放大位置", "Position")} value={spot()}
        options={[...(props.auto || spot() < 0 ? [[-1, props.auto?.x === props.zoom.x && props.auto.y === props.zoom.y ? say("点击的位置", "Where you clicked") : say("自定位置", "Custom position")] as [number, string]] : []), ...SPOTS.map((s, n): [number, string] => [n, say(s[0], s[1])])]}
        onChange={(n) => { const s = SPOTS[n]; if (s) props.change({ x: s[2], y: s[3] }); else if (props.auto) props.change({ x: props.auto.x, y: props.auto.y }); }}
      />
      <Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{say("也可以直接点击画面，放大所点的位置", "Or click the picture to zoom in on that spot")}</Text>
      <View style={{ flexDirection: "row" }}><Act title={say("移除这段放大", "Remove this zoom")} symbol="trash" onPress={() => props.change(null)} /></View>
    </View>
  );
}
