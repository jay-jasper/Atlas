// 转写和字幕的窗口：左边两列文件，录音和字幕；右边是录音转成的稿子，或者能直接调的字幕。
import { accent, Act, copyText, Desk, DeskBar, fade, files as dialogs, look, Nothing, page as colors, perform, say, Segments, Sheet, SideItem, Symbol, TextField } from "atlas-sdk";
import { cleanup, effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { nameOf, pathOf } from "../shared/files";
import { FixTable } from "../shared/FixTable";
import { Download, WINDOWS } from "../shared/models";
import { SpeechLanguage } from "../shared/speech";
import { clear, ears, fixes, open, options, outdated, page, refused, save, script, sounds, SOUNDS, subs, SUBS, take, tune, unsaved } from "./desk";
import { type Format, FORMATS } from "./script";
import { Tuning } from "./Tuning";

export const wrong = () => (look().dark ? "#ff8a80" : "#b3261e");
export const pick = () => perform(async () => take(await dialogs.pick({ types: page() === "make" ? SOUNDS : SUBS, many: true })));
const list = () => (page() === "make" ? sounds : subs);

export function Room() {
  const over = signal(false);
  cleanup(clear);
  effect(() => {
    const path = subs.current();
    if (path) untracked(() => void open(path));
  });
  const always = { scope: "window", when: "always" } as const;
  keymap.bind("mod+enter", () => { if (page() === "make" && !sounds.todo().length) void perform(() => save()); else void list().go(); }, always);
  keymap.bind("mod+shift+c", () => { const now = page() === "make" && sounds.current() && script(sounds.current()!); if (now) void perform(() => copyText(now.text)); }, always);
  keymap.bind("mod+.", () => list().cancel(), always);
  keymap.bind("mod+o", () => void pick(), always);
  keymap.bind("mod+shift+f", () => { if (list().outs().length) void perform(() => dialogs.reveal(list().outs())); }, always);
  keymap.bind("mod+1", () => page.set("make"), always);
  keymap.bind("mod+2", () => page.set("subtitles"), always);
  return (
    <View style={{ flex: 1 }} onFileDragEnter={() => over.set(true)} onFileDragLeave={() => over.set(false)} onFileDrop={({ uris }) => { over.set(false); take(uris.map(pathOf)); }}>
      <Desk
        sideWidth={228}
        side={
          <>
            <SideItem title={say("转写", "Transcribe")} symbol="waveform" count={sounds.files().length || ""} on={page() === "make"} onPress={() => page.set("make")} />
            <Each of={sounds.files()}>{(path) => <File path={path()} of={sounds} page="make" />}</Each>
            <View style={{ height: 8 }} />
            <SideItem title={say("调整字幕", "Subtitles")} symbol="captions.bubble" count={subs.files().length || ""} on={page() === "subtitles"} onPress={() => page.set("subtitles")} />
            <Each of={subs.files()}>{(path) => <File path={path()} of={subs} page="subtitles" />}</Each>
            <View style={{ marginTop: 12, paddingHorizontal: 6, flexDirection: "row" }}><Act title={say("添加文件…", "Add files…")} symbol="plus" onPress={pick} /></View>
          </>
        }
      >
        <If when={list().files().length} else={
          <View style={{ flex: 1 }}>
            <DeskBar title={page() === "make" ? say("转写", "Transcribe") : say("调整字幕", "Subtitles")} />
            <View style={{ flex: 1, margin: 20, marginTop: 4, borderRadius: 18, borderWidth: 1.5, borderStyle: "dashed", borderColor: over() ? accent() : fade(colors().sub, 0.4), backgroundColor: over() ? fade(accent(), 0.08) : "transparent" }}>
              <Nothing
                symbol={page() === "make" ? "waveform" : "captions.bubble"}
                title={page() === "make" ? say("将录音或视频拖到这里", "Drop audio or video here") : say("将字幕文件拖到这里", "Drop subtitle files here")}
                note={refused() || (page() === "make" ? say("在这台 Mac 上转为文字，声音不会上传", "It’s turned into text on this Mac. The audio never leaves it.") : say("支持乱码文件，会自动识别编码", "Garbled ones work too. The text encoding is detected for you."))}
              >
                <Act strong title={say("选择文件…", "Choose files…")} onPress={pick} />
              </Nothing>
            </View>
          </View>
        }>
          <If when={page() === "make"} else={<Tuning />}><Script /></If>
        </If>
      </Desk>
    </View>
  );
}

/** 左边的一个文件：做到哪了，一眼能看见。 */
function File(props: { path: string; of: typeof sounds; page: "make" | "subtitles" }) {
  const one = () => props.of.results()[props.path];
  const going = () => props.of.busy()?.files.includes(props.path) ?? false;
  const on = () => page() === props.page && props.of.picked() === props.path;
  return (
    <View
      role="option"
      accessibilityLabel={nameOf(props.path)}
      accessibilityState={{ selected: on() }}
      onPress={() => { props.of.picked.set(props.path); page.set(props.page); }}
      hoverStyle={on() ? undefined : { backgroundColor: fade(colors().text, 0.05) }}
      style={{ height: 30, paddingLeft: 14, paddingRight: 5, gap: 8, borderRadius: 8, flexDirection: "row", alignItems: "center", backgroundColor: on() ? fade(accent(), 0.18) : "transparent" }}
    >
      <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: colors().text }}>{nameOf(props.path)}</Text>
      <If when={one()} else={<If when={going()}><View accessible accessibilityLabel={say("正在处理", "Processing")}><Symbol name="ellipsis" size={12} color={accent()} /></View></If>}>
        {(m) => <View accessible accessibilityLabel={m().failed ? say("失败", "Failed") : say("已完成", "Done")}><Symbol name={m().failed ? "exclamationmark.triangle.fill" : "checkmark"} size={11} color={m().failed ? wrong() : accent()} /></View>}
      </If>
      <If when={!going()}>
        <View role="button" accessibilityLabel={say(`移除 ${nameOf(props.path)}`, `Remove ${nameOf(props.path)}`)} onPress={() => props.of.drop(props.path)} hoverStyle={{ backgroundColor: colors().shore }} style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" }}><Symbol name="xmark" size={8} /></View>
      </If>
    </View>
  );
}

/** 顶栏右边：动手、取消。做到哪了写在内容里。 */
export function Go(props: { of: typeof sounds; title: string }) {
  return (
    <If when={props.of.busy()} else={
      <>
        <If when={props.of.outs().length}><Act title={say("在访达中显示", "Show in Finder")} onPress={() => perform(() => dialogs.reveal(props.of.outs()))} /></If>
        <If when={props.of.todo().length}><Act strong title={props.of.todo().every((f) => props.of.results()[f]) ? say("重试", "Try again") : props.title} onPress={() => void props.of.go()} /></If>
      </>
    }>
      <Act title={say("取消", "Cancel")} onPress={props.of.cancel} />
    </If>
  );
}
export function Going(props: { of: typeof sounds; label: string }) {
  return (
    <If when={props.of.busy()}>
      {(now) => (
        <View style={{ gap: 9 }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}>
            <Text style={{ fontSize: 28, fontWeight: 700, fontVariant: ["tabular-nums"], color: accent() }}>{`${Math.floor(now().at * 100)}%`}</Text>
            <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: colors().sub }}>{[now().text, now().left].filter(Boolean).join("  ")}</Text>
          </View>
          <View role="progressbar" accessibilityLabel={props.label} accessibilityValue={{ now: Math.floor(now().at * 100), min: 0, max: 100 }} style={{ height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: colors().selected }}>
            <View style={{ height: 6, width: `${now().at * 100}%`, backgroundColor: accent() }} />
          </View>
        </View>
      )}
    </If>
  );
}

const NAMES: Record<Format, () => string> = { txt: () => say("文字", "Text"), srt: () => "SRT", vtt: () => "VTT", md: () => say("带时间", "Timed") };
/** 转写这一页：上面怎么转，下面是稿子。 */
function Script() {
  const change = (next: Partial<ReturnType<typeof options>>) => void perform(() => options.set({ ...options(), ...next }));
  const path = () => sounds.current()!;
  const made = () => sounds.results()[path()];
  const n = () => sounds.todo().length;
  const fixing = signal(false);
  return (
    <View style={{ flex: 1 }}>
      <DeskBar title={say("转写", "Transcribe")} note={nameOf(path())}>
        <If when={!sounds.busy() && !n() && outdated().length}><Act title={say("按新设置重新转写", "Transcribe again")} symbol="arrow.clockwise" onPress={() => sounds.go(outdated())} /></If>
        <Go of={sounds} title={n() > 1 ? say(`转写 ${n()} 个`, `Transcribe ${n()}`) : say("开始转写", "Transcribe")} />
      </DeskBar>
      <View style={{ paddingHorizontal: 22, paddingBottom: 14, gap: 14 }}>
        <View style={{ gap: 22, flexDirection: "row", alignItems: "flex-end" }}>
          <View style={{ flex: 1, gap: 22, flexDirection: "row", alignItems: "flex-start", opacity: sounds.busy() ? 0.45 : 1, pointerEvents: sounds.busy() ? "none" : "auto" }}>
            <SpeechLanguage auto value={options().language} onChange={(language) => change({ language })} />
            <View style={{ flex: 1 }}><TextField testID="hints" label={say("可能出现的人名和术语", "Names and terms")} value={options().hints} onChange={(hints) => change({ hints })} placeholder={say("选填，用逗号分隔", "Optional. Separate with commas")} /></View>
          </View>
          <Act title={fixes().length ? say(`经常听错的词 ${fixes().length}`, `Corrections ${fixes().length}`) : say("经常听错的词", "Corrections")} symbol="character.cursor.ibeam" on={fixing()} onPress={() => fixing.set(!fixing())} />
        </View>
        <If when={fixing()}>
          <View style={{ gap: 8 }}>
            <Text style={{ fontSize: 12, lineHeight: 17, color: colors().sub }}>{say("添加一次，以后每次都会自动更正。已转写的文字会立即更正，无需重新转写。", "Add it once and it’s corrected every time. Finished transcripts are corrected right away, with no need to transcribe again.")}</Text>
            <Scroll style={{ maxHeight: 190 }}><FixTable fixes={fixes()} onChange={(next) => perform(() => fixes.set(next))} /></Scroll>
          </View>
        </If>
      </View>
      <Sheet style={{ flex: 1, marginHorizontal: 22, marginBottom: 20 }}>
        <Top path={path()} onFormat={(format) => change({ format })} />
        <If when={sounds.failed() || refused()}>{(why) => <Text accessibilityLiveRegion="polite" style={{ paddingHorizontal: 24, paddingTop: 18, fontSize: 13, color: wrong() }}>{why()}</Text>}</If>
        <If when={ears.now() || sounds.busy()?.files.includes(path())} else={
          <If when={script(path())} else={
            <If when={made()?.failed} else={<Nothing symbol="text.quote" title={say("转写的文字会显示在这里", "The text will appear here")} note={WINDOWS ? say("在这台电脑上转写，保存在原文件旁边。目前只能识别中文和英文，首次使用需要下载约 150 MB 的模型。", "It’s done on this PC and saved next to the original. Only Chinese and English are recognized for now, and the first time needs a download of about 150 MB.") : say("在这台 Mac 上转写，保存在原文件旁边。首次使用某种语言时，系统可能需要先下载。", "It’s done on this Mac and saved next to the original. The first time you use a language, macOS may need to download it.")} />}>
              {(why) => <Nothing symbol="exclamationmark.triangle" title={say("未能转写此文件", "Couldn’t transcribe this file")} note={why()} />}
            </If>
          }>
            {(one) => <Scroll style={{ flex: 1 }}><View style={{ paddingHorizontal: 24, paddingVertical: 18 }}><Text style={{ maxWidth: 680, fontSize: 14, lineHeight: 24, userSelect: "text", color: colors().text }}>{one().text}</Text></View></Scroll>}
          </If>
        }>
          <View style={{ flex: 1, padding: 32, justifyContent: "center" }}><If when={!ears.now()} else={<Download of={ears} note={say("下载完成后会自动开始转写", "Transcribing starts when the download finishes")} />}><Going of={sounds} label={say("转写", "Transcribe")} /></If></View>
        </If>
      </Sheet>
    </View>
  );
}

/** 稿子上面一条：看成、存成哪种格式，存在哪了，拿去干什么。 */
function Top(props: { path: string; onFormat: (format: Format) => void }) {
  const one = () => (sounds.busy() ? null : script(props.path));
  const timed = () => options().format === "srt" || options().format === "vtt";
  const adjust = async () => {
    if (!one()!.saved) await save([props.path]);
    tune(one()!.out!);
  };
  const n = () => unsaved().length;
  const name = () => NAMES[options().format]();
  return (
    <View style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 7, borderBottomWidth: 1, borderColor: colors().shore }}>
      <View style={{ gap: 8, flexDirection: "row", alignItems: "center" }}>
        <Segments label={say("保存为", "Save as")} value={options().format} options={FORMATS.map((value) => ({ value, title: NAMES[value]() }))} onChange={props.onFormat} />
        <View style={{ flex: 1 }} />
        <If when={one()}>
          <Act bare symbol="doc.on.doc" title={say("复制全部文字", "Copy all text")} onPress={() => perform(() => copyText(one()!.text))} />
          <If when={timed()}><Act title={say("调整时间", "Adjust timing")} symbol="captions.bubble" onPress={() => perform(adjust)} /></If>
          <If when={n()}><Act strong={!sounds.todo().length} title={n() > 1 ? say(`保存 ${n()} 个`, `Save ${n()}`) : say("保存", "Save")} onPress={() => perform(() => save())} /></If>
        </If>
      </View>
      <If when={one()}>
        {(it) => <Text style={{ paddingHorizontal: 10, fontSize: 12, numberOfLines: 1, color: colors().sub }}>{it().saved ? say(`已保存：${nameOf(it().out!)}，识别的语言是${it().language}`, `Saved as ${nameOf(it().out!)}. Language: ${it().language}.`) : it().out ? say(`更改尚未保存，识别的语言是${it().language}`, `Changes aren’t saved yet. Language: ${it().language}.`) : say(`此格式尚未保存，识别的语言是${it().language}`, `Not saved as ${name()} yet. Language: ${it().language}.`)}</Text>}
      </If>
    </View>
  );
}
