// 大窗口：上边垂下来的就是提词窗，样子和真的一样；左边是稿子，中间写稿，每段上面写着念到这里过了多久，点一下从那里开始。
import { accent, Act, BAR, Desk, DeskBar, audio, fade, look, Nothing, openInAtlas, page, perform, say, Segments, SideItem, Symbol, Tune } from "atlas-sdk";
import { cleanup, computed, keymap, platform, resource, signal, Text, untracked, View } from "nsh";
import { Editor, type EditorRef, Input, Popover, TitleBar } from "nsh/base";
import { Menu } from "nsh/desktop";
import { Dress, popup } from "./Dress";
import { again, all, byId, change, clock, create, drop, earsFor, edit, fetchPack, flush, gone, lastId, loading, type Mode, nameOf, now, paceText, pick, putBack, ready, refused, round, type Script, start, strip, timeText } from "./prompter";
import { countOf, marksOf, partsOf, secondsOf } from "./words";

/** 预览里的字缩小多少，一屏才看得到几行。 */
const SMALL = 0.6;

export function Stage(props: { given?: string }) {
  const open = signal<string | null>(null);
  /** 光标在第几行，预览跟着它。 */
  const line = signal(0);
  const loaded = signal(false);
  const script = () => byId(open());
  const show = (id: string | null) => { open.set(id); line.set(0); };
  const add = () => perform(async () => show(await create()));
  void perform(async () => {
    await ready;
    if (props.given === "new") show(await create());
    else show((byId(props.given ?? null) ?? byId(lastId()) ?? all()[0])?.id ?? null);
    loaded.set(true);
  });
  // 关窗口时把没存的存好
  cleanup(() => void perform(flush));
  const remove = (id: string) => perform(async () => {
    const at = all().findIndex((one) => one.id === id);
    await drop(id);
    if (open() === id) show((all()[at] ?? all()[at - 1])?.id ?? null);
  });
  const back = () => perform(async () => show((await putBack()) ?? open()));
  const window = { scope: "window", when: "always" } as const;
  keymap.bind("mod+n", () => void add(), window);
  keymap.bind("mod+enter", () => void perform(() => start(script())), window);
  const menu = (one: Script, at: { x: number; y: number }) => void Menu.popup([
    { label: say("开始提词", "Start"), symbol: "play", onSelect: () => void perform(() => start(byId(one.id))) },
    { type: "separator" },
    { label: say("删除", "Delete"), symbol: "trash", onSelect: () => void remove(one.id) },
  ], at);
  return (
    <Desk
      sideWidth={220}
      side={
        <>
          <View style={{ height: 30, paddingLeft: 10, paddingRight: 2, marginBottom: 4, flexDirection: "row", alignItems: "center" }}>
            <Text role="header" style={{ flex: 1, fontSize: 15, fontWeight: 700, color: page().text }}>{say("稿子", "Scripts")}</Text>
            <Act bare symbol="square.and.pencil" title={say("新建稿子", "New script")} onPress={add} />
          </View>
          <Each of={all()} key={(one) => one.id}>
            {(one) => <View onContextMenu={(event) => menu(one(), event.pagePosition)}><SideItem title={nameOf(one())} count={clock(Math.round(secondsOf(one().text, now().pace)))} on={open() === one().id} onPress={() => show(one().id)} /></View>}
          </Each>
        </>
      }
      foot={
        <If when={gone().at(-1)}>
          {(last) => (
            <View role="status" style={{ minHeight: 40, paddingLeft: 12, paddingRight: 5, gap: 4, borderRadius: 12, flexDirection: "row", alignItems: "center", backgroundColor: page().selected }}>
              <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().text }}>{say(`已删除“${nameOf(last().script)}”`, `Deleted “${nameOf(last().script)}”`)}</Text>
              <Act title={say("撤销", "Undo")} onPress={back} />
            </View>
          )}
        </If>
      }
    >
      <If when={script()} else={
        <>
          <DeskBar title="" />
          <If when={loaded()}>
            <Nothing symbol="text.alignleft" title={say("还没有稿子", "No scripts yet")} note={say("写下要说的话，开始后会显示在摄像头旁边，并随你的朗读滚动", "Write what you want to say. It sits right by the camera and keeps pace as you read.")}>
              <Act strong title={say("新建稿子", "New script")} onPress={add} />
            </Nothing>
          </If>
        </>
      }>
        {(one) => (
          <Each of={[one().id]} key={(id) => id}>
            {(id) => <Desktop id={id()} line={line()} moved={line.set} remove={() => remove(id())} />}
          </Each>
        )}
      </If>
    </Desk>
  );
}

function Desktop(props: { id: string; line: number; moved: (line: number) => void; remove: () => void }) {
  const id = untracked(() => props.id);
  const script = () => byId(id) ?? { id, title: "", text: "" };
  const parts = computed(() => partsOf(script().text, now().pace));
  const part = () => parts().findLast((one) => one.line <= props.line) ?? parts()[0];
  const count = () => countOf(script().text);
  const long = () => timeText(secondsOf(script().text, now().pace));
  return (
    <>
      <View style={{ height: 232, backgroundColor: page().water }}>
        <TitleBar style={{ position: "absolute", left: 0, right: 0, top: 0, height: BAR, paddingRight: 16, gap: 4, alignItems: "center", justifyContent: "flex-end" }}>
          <Act bare symbol="trash" title={say("删除这份稿子", "Delete script")} onPress={props.remove} />
          <Tune />
        </TitleBar>
        <Preview text={script().text.slice(part()?.from ?? 0)} />
        <Deck script={script()} />
      </View>
      <View style={{ flex: 1, alignItems: "center" }}>
        <View style={{ flex: 1, width: "100%", maxWidth: 760, paddingHorizontal: 34, paddingTop: 20 }}>
          <Input testID="title" autoCorrect={false} accessibilityLabel={say("标题", "Title")} placeholder={script().text.trim() ? nameOf({ ...script(), title: "" }) : say("标题", "Title")} value={script().title} onChange={({ value }) => edit(id, { title: value })} style={{ height: 36, fontSize: 24, fontWeight: 700, color: page().text, placeholderColor: fade(page().sub, 0.6) }} />
          <Paper id={id} parts={parts()} moved={props.moved} />
        </View>
      </View>
      <View style={{ height: 38, paddingHorizontal: 22, gap: 16, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
        <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().text }}>{count().chars + count().words ? say(`${count().chars + count().words} ${count().words > count().chars ? "词" : "字"}，${long()}`, `${count().chars + count().words} words, ${long().toLowerCase()}`) : ""}</Text>
        <Text style={{ flex: 1, fontSize: 12, textAlign: "right", numberOfLines: 1, color: page().sub }}>{say("方括号里的内容不用念，例如 [看镜头]。写 [停] 会暂停两秒。", "Text in brackets isn’t read, like [smile]. [pause] waits two seconds.")}</Text>
      </View>
    </>
  );
}

/** 写稿的地方。每段上面一行小字，写着念到这里过了多久，点了从这里开始。 */
function Paper(props: { id: string; parts: ReturnType<typeof partsOf>; moved: (line: number) => void }) {
  const id = untracked(() => props.id);
  const first = untracked(() => byId(id)?.text ?? "");
  let editor: EditorRef | undefined;
  const text = () => byId(id)?.text ?? "";
  // 空的稿子一打开就能写
  if (!first) setTimeout(() => editor?.focus(), 80);
  // 编辑器按写的字体量宽度，中文在 ui-serif 里其实是宋体，量得不准会切掉行尾
  const font = () => (look().font.includes("serif") ? (/\p{Script=Han}/u.test(text()) ? "Songti SC" : "ui-serif") : "system-ui");
  const marks = computed(() => text().split("\n").flatMap((line, n) => marksOf(line).map((one) => ({ range: { start: { line: n, column: one.from }, end: { line: n, column: one.to } }, style: { borderRadius: 4, backgroundColor: fade(accent(), 0.18) } }))));
  return (
    <Editor
      ref={(node) => (editor = node)}
      defaultValue={first}
      accessibilityLabel={say("稿子", "Script")}
      placeholder={say("在这里输入或粘贴要说的话。空一行即为新的一段。", "Write or paste what you want to say. Leave a blank line to start a new part.")}
      lineNumbers={false} folding={false} indentGuides={false} activeLine={false} highlighting={false} autoClose={false} autoIndent={false} completion={false} softWrap
      fontFamily={font()} fontSize={16} lineHeight={28}
      styles={{ content: { color: page().text, padding: 0, paddingBottom: 24 }, caret: { backgroundColor: accent() }, selection: { backgroundColor: fade(accent(), 0.25) }, placeholder: { color: page().sub }, gutter: { width: 0, padding: 0 } }}
      decorations={marks()}
      blocks={props.parts.map((one) => ({ id: String(one.line), line: one.line, placement: "above" as const, height: 24 }))}
      renderBlock={(block) => {
        const at = () => props.parts.find((one) => one.line === block.line);
        const label = () => (at()?.at ? say(`从 ${clock(at()!.at)} 开始`, `Start at ${clock(at()!.at)}`) : say("从头开始", "Start from the top"));
        return (
          <View style={{ height: 24, flexDirection: "row", alignItems: "flex-end" }}>
            <View role="button" accessibilityLabel={label()} onPress={() => void perform(() => start(byId(id), at()?.from ?? 0))} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 22, marginLeft: -8, paddingHorizontal: 8, gap: 5, borderRadius: 11, flexDirection: "row", alignItems: "center" }}>
              <Symbol name="play.fill" size={8} color={accent()} />
              <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{clock(at()?.at ?? 0)}</Text>
            </View>
          </View>
        );
      }}
      onChange={({ value }) => edit(id, { text: value })}
      onSelectionChange={({ selections }) => props.moved(selections.at(-1)?.head.line ?? 0)}
      style={{ flex: 1, marginTop: 2, backgroundColor: "transparent" }}
    />
  );
}

/** 从窗口上边垂下来的一小块，字号、对齐、镜像、深浅都照现在选的画。 */
function Preview(props: { text: string }) {
  const size = () => now().size * SMALL;
  const tall = () => size() * now().gap;
  const text = () => props.text.slice(0, 260).replace(/\n+/g, "\n").trim() || say("开始后，稿子会这样显示在摄像头旁边。念过的部分变淡，接下来要念的部分高亮。", "This is how your script appears next to the camera. What you’ve read fades, and what’s next stays bright.");
  /** 前面几个字画成念过的。 */
  const read = () => { const all = text(); const space = all.indexOf(" ", 8); return /\p{Script=Han}/u.test(all.slice(0, 8)) || space < 0 ? 5 : space + 1; };
  return (
    <View accessible={false} style={{ height: 134, alignItems: "center", pointerEvents: "none" }}>
      <View style={{ width: 440, maxWidth: "78%", height: 122, paddingTop: 22, paddingHorizontal: 22, overflow: "hidden", borderBottomLeftRadius: 18, borderBottomRightRadius: 18, backgroundColor: fade("#000000", now().back), transform: now().mirror ? [{ scaleX: -1 }] : [] }}>
        <View style={{ position: "absolute", top: 6, left: 0, right: 0, alignItems: "center" }}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: "#1C2B45", borderWidth: 1, borderColor: "#3A4A66" }} /></View>
        <View style={{ height: Math.max(1, Math.floor(94 / tall())) * tall(), overflow: "hidden" }}>
          <Text style={{ fontSize: size(), lineHeight: tall(), fontWeight: 500, textAlign: now().align, color: "#FFFFFF" }}>
            <Text style={{ color: "#FFFFFF66" }}>{text().slice(0, read())}</Text>{text().slice(read())}
          </Text>
        </View>
      </View>
    </View>
  );
}

/** 怎么走、多快、什么样、开始。 */
function Deck(props: { script: Script }) {
  const dress = signal(false);
  const mode = () => now().mode;
  const pace = (by: number) => perform(() => change({ pace: Math.min(2.5, Math.max(0.4, Math.round(now().pace * 20 + by) / 20)) }));
  return (
    <View style={{ gap: 6, alignItems: "center" }}>
      <View style={{ height: 30, gap: 12, flexDirection: "row", alignItems: "center" }}>
        <Segments<Mode> label={say("滚动方式", "How it scrolls")} value={mode()} options={[{ value: "even", title: say("匀速", "Steady") }, { value: "voice", title: say("出声时滚动", "While I talk") }, ...(platform.os === "windows" ? [] : [{ value: "follow" as const, title: say("跟读", "Follow me") }])]} onChange={(next) => void perform(() => pick(next))} />
        <If when={mode() !== "follow"}>
          <View role="group" accessibilityLabel={say("语速", "Speed")} style={{ height: 28, paddingHorizontal: 2, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: page().selected }}>
            <Act bare symbol="minus" title={say("减慢", "Slower")} onPress={() => pace(-1)} />
            <Text style={{ minWidth: 72, fontSize: 12, textAlign: "center", fontVariant: ["tabular-nums"], color: page().text }}>{paceText(now().pace)}</Text>
            <Act bare symbol="plus" title={say("加快", "Faster")} onPress={() => pace(1)} />
          </View>
        </If>
        <Popover
          open={dress()} onOpenChange={(event) => dress.set(event.open)} placement="bottom" align="center" offset={6} margin={12} popupStyle={popup()}
          trigger={<Act symbol="textformat.size" title={say("文字和外观", "Text and appearance")} on={dress()} onPress={() => dress.set(!dress())} />}
        >
          <View class={look().font}><Dress /></View>
        </Popover>
        <If when={strip.on()}><Act title={say("关闭", "Close")} symbol="xmark" onPress={() => perform(strip.stop)} /></If>
        <Act strong symbol="play.fill" title={strip.on() ? say("从头开始", "Start over") : say("开始", "Start")} disabled={!props.script.text.trim()} onPress={() => perform(() => start(props.script))} />
      </View>
      <Hint text={props.script.text} />
    </View>
  );
}

/** 选的走法是怎么回事，缺什么、怎么补。 */
function Hint(props: { text: string }) {
  const mode = () => now().mode;
  // 稿子开头变了，语言才可能变，不用每打一个字问一次
  const head = computed(() => (mode() === "even" ? "" : props.text.slice(0, 40)));
  const ears = resource(() => [mode(), now().language, head(), round()] as const, ([how]) => (how === "even" ? null : earsFor(untracked(() => props.text)).catch(() => null)));
  const state = (): { text: string; act?: { title: string; run: () => unknown } } => {
    const have = ears();
    if (mode() === "even") return { text: say("以固定速度持续滚动，可以在这里调节，朗读时也能调节", "Scrolls steadily at this speed. You can also change it while you read.") };
    if (have?.mic === "no") return { text: say("没有麦克风权限，暂时匀速滚动。打开权限后即可使用。", "No microphone access, so it scrolls steadily for now. Turn on access to use this."), act: { title: say("打开设置", "Open Settings"), run: () => (refused() ? openInAtlas() : audio.openSettings()) } };
    if (mode() === "voice") return { text: say("你说话时滚动，停下时暂停。只检测有没有声音，不识别内容。", "Scrolls while you talk and pauses when you stop. It only detects sound, not words.") };
    if (loading() !== null) return { text: say(`正在下载语音识别文件，${Math.round(loading()! * 100)}%`, `Downloading speech recognition files, ${Math.round(loading()! * 100)}%`) };
    if (have?.pack === "none") return { text: say(`这台 Mac 的系统无法识别${have.name}，将匀速滚动`, `This Mac can’t recognize ${have.name}, so it will scroll steadily`) };
    if (have?.pack === "download") return { text: say(`需要先下载“${have.name}”的语音识别文件，系统不会提前显示大小`, `Needs the speech recognition files for ${have.name}. macOS doesn’t show their size in advance`), act: { title: say("下载", "Download"), run: () => fetchPack(have.language) } };
    return { text: say("随你的朗读滚动，漏字、念错都没关系。在本机识别，声音不会离开这台 Mac。", "Follows your voice, even if you skip or misread words. Speech is recognized on this Mac and audio never leaves it.") };
  };
  return (
    <View style={{ height: 30, gap: 8, flexDirection: "row", alignItems: "center" }}>
      <Text accessibilityLiveRegion="polite" style={{ flexShrink: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{state().text}</Text>
      <If when={state().act}>{(act) => <Act title={act().title} onPress={() => perform(act().run)} />}</If>
    </View>
  );
}
