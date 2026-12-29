// 转写和字幕的窗口：左边两列文件，录音和字幕；右边是录音转成的稿子，或者能直接调的字幕。
import { accent, Act, Desk, DeskBar, fade, files as dialogs, look, Nothing, page as colors, perform, program, say, Segments, Sheet, SideItem, Symbol, TextField } from "atlas-sdk";
import { cleanup, effect, keymap, resource, Scroll, signal, Text, untracked, View } from "nsh";
import { type Made, nameOf, pathOf, reveal } from "../shared/files";
import { SpeechLanguage } from "../shared/speech";
import { clear, open, options, page, refused, sounds, SOUNDS, subs, SUBS, take, tune } from "./desk";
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
  keymap.bind("mod+enter", () => void list().go(), always);
  keymap.bind("mod+.", () => list().cancel(), always);
  keymap.bind("mod+o", () => void pick(), always);
  keymap.bind("mod+shift+f", () => { if (list().outs().length) void perform(() => reveal("transcribe", list().outs())); }, always);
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
            <SideItem title={say("调字幕", "Subtitles")} symbol="captions.bubble" count={subs.files().length || ""} on={page() === "subtitles"} onPress={() => page.set("subtitles")} />
            <Each of={subs.files()}>{(path) => <File path={path()} of={subs} page="subtitles" />}</Each>
            <View style={{ marginTop: 12, paddingHorizontal: 6, flexDirection: "row" }}><Act title={say("加文件", "Add files")} symbol="plus" onPress={pick} /></View>
          </>
        }
      >
        <If when={list().files().length} else={
          <View style={{ flex: 1 }}>
            <DeskBar title={page() === "make" ? say("转写", "Transcribe") : say("调字幕", "Subtitles")} />
            <View style={{ flex: 1, margin: 20, marginTop: 4, borderRadius: 18, borderWidth: 1.5, borderStyle: "dashed", borderColor: over() ? accent() : fade(colors().sub, 0.4), backgroundColor: over() ? fade(accent(), 0.08) : "transparent" }}>
              <Nothing
                symbol={page() === "make" ? "waveform" : "captions.bubble"}
                title={page() === "make" ? say("把录音或视频拖进来", "Drop audio or video here") : say("把字幕文件拖进来", "Drop subtitle files here")}
                note={refused() || (page() === "make" ? say("全在这台电脑上转成文字，声音不会传出去", "It’s turned into text on this Mac. The audio never leaves it") : say("打开是乱码的也行，会自己认编码", "Garbled ones work too. The text encoding is detected for you"))}
              >
                <Act strong title={say("选文件", "Choose files")} onPress={pick} />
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
      <If when={one()} else={<If when={going()}><View accessible accessibilityLabel={say("正在做", "Working")}><Symbol name="ellipsis" size={12} color={accent()} /></View></If>}>
        {(m) => <View accessible accessibilityLabel={m().failed ? say("没成", "Failed") : say("做好了", "Done")}><Symbol name={m().failed ? "exclamationmark.triangle.fill" : "checkmark"} size={11} color={m().failed ? wrong() : accent()} /></View>}
      </If>
      <If when={!going()}>
        <View role="button" accessibilityLabel={say(`不要 ${nameOf(props.path)}`, `Remove ${nameOf(props.path)}`)} onPress={() => props.of.drop(props.path)} hoverStyle={{ backgroundColor: colors().shore }} style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" }}><Symbol name="xmark" size={8} /></View>
      </If>
    </View>
  );
}

/** 顶栏右边：动手、取消。做到哪了写在内容里。 */
export function Go(props: { of: typeof sounds; title: string }) {
  return (
    <If when={props.of.busy()} else={
      <>
        <If when={props.of.outs().length}><Act title={say("在访达里显示", "Show in Finder")} onPress={() => perform(() => reveal("transcribe", props.of.outs()))} /></If>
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

const FORMATS = () => [{ value: "txt", title: say("文字", "Text") }, { value: "srt", title: say("字幕 SRT", "Subtitles") }, { value: "md", title: say("带时间的文字", "Timed text") }];
/** 转写这一页：上面怎么转，下面是稿子。 */
function Script() {
  const change = (next: Partial<ReturnType<typeof options>>) => { void options.set({ ...options(), ...next }); sounds.again(); };
  const path = () => sounds.current()!;
  const made = () => sounds.results()[path()];
  const waiting = () => sounds.busy()?.files.includes(path()) && !made();
  const n = () => sounds.todo().length;
  return (
    <View style={{ flex: 1 }}>
      <DeskBar title={say("转写", "Transcribe")} note={nameOf(path())}>
        <Go of={sounds} title={n() > 1 ? say(`转写 ${n()} 个`, `Transcribe ${n()}`) : say("转成文字", "Transcribe")} />
      </DeskBar>
      <View style={{ paddingHorizontal: 22, paddingBottom: 14, gap: 22, flexDirection: "row", alignItems: "flex-start", opacity: sounds.busy() ? 0.45 : 1, pointerEvents: sounds.busy() ? "none" : "auto" }}>
        <SpeechLanguage program="transcribe" auto value={options().language} onChange={(language) => change({ language })} />
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 13, color: colors().sub }}>{say("存成", "Save as")}</Text>
          <Segments label={say("存成", "Save as")} value={options().format} options={FORMATS()} onChange={(format) => change({ format })} />
        </View>
        <View style={{ flex: 1 }}><TextField testID="hints" label={say("会出现的人名、术语", "Names and terms")} value={options().hints} onChange={(hints) => change({ hints })} placeholder={say("用逗号隔开，可以不填", "Separate with commas. Optional")} /></View>
      </View>
      <Sheet style={{ flex: 1, marginHorizontal: 22, marginBottom: 20 }}>
        <If when={sounds.failed() || refused()}>{(why) => <Text accessibilityLiveRegion="polite" style={{ paddingHorizontal: 24, paddingTop: 18, fontSize: 13, color: wrong() }}>{why()}</Text>}</If>
        <If when={waiting()} else={
          <If when={made()} else={<Nothing symbol="text.quote" title={say("转好的文字会出现在这里", "The text will appear here")} note={say("全在这台电脑上转，存在原文件旁边。第一次用某种语言，系统可能要先下载它", "It’s done on this Mac and saved next to the original. The first time you use a language, macOS may need to download it")} />}>
            {(m) => <If when={!m().failed} else={<Nothing symbol="exclamationmark.triangle" title={say("这个没转成", "Couldn’t transcribe this one")} note={m().failed} />}><Written made={m()} /></If>}
          </If>
        }>
          <View style={{ flex: 1, padding: 32, justifyContent: "center" }}><Going of={sounds} label={say("转写", "Transcribe")} /></View>
        </If>
      </Sheet>
    </View>
  );
}

/** 转好的稿子，字能选。 */
function Written(props: { made: Made }) {
  const text = resource(() => props.made.out, (out) => (out ? program.json<string>("subtitles", ["read", out]).catch((error: Error) => error.message) : ""));
  const srt = () => props.made.out?.endsWith(".srt") === true;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ minHeight: 46, paddingHorizontal: 24, paddingVertical: 9, gap: 10, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderColor: colors().shore }}>
        <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: colors().sub }}>{say(`存好了：${nameOf(props.made.out ?? "")}，听到的是${props.made.note ?? ""}`, `Saved as ${nameOf(props.made.out ?? "")}. Heard ${props.made.note ?? ""}`)}</Text>
        <If when={srt()}><Act strong title={say("接着调字幕", "Adjust subtitles")} symbol="captions.bubble" onPress={() => tune(props.made.out!)} /></If>
      </View>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingVertical: 18 }}><Text style={{ maxWidth: 680, fontSize: 14, lineHeight: 24, userSelect: "text", color: colors().text }}>{text() ?? ""}</Text></View>
      </Scroll>
    </View>
  );
}
