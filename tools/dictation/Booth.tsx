// 录音间：左边是键盘最下面那一排，点哪个键就按住哪个键说话；右边是说过的话。
import { accent, Act, ai, audio, AiLine, AiTrouble, copyText, Desk, DeskBar, fade, inkOn, Nothing, page, perform, say, SearchBox, SettingRow, Shortcuts, speech, Symbol, Toggle } from "atlas-sdk";
import { cleanup, List, resource, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Device } from "../shared/Device";
import { FixTable } from "../shared/FixTable";
import { Download, gate, hearing, SPEECH, WINDOWS } from "../shared/models";
import { change, changed, changeFixes, clear, fixes, forget, held, now, type Said, saidWith, spoken, trouble, whenOf } from "./voice";

/** 键盘最下面一排，从左到右。有 `key` 的能选。 */
const KEYS: { face: string; wide: number; key?: string }[] = WINDOWS ? [
  { face: "Ctrl", wide: 1.2 }, { face: "Win", wide: 1 }, { face: "Alt", wide: 1 }, { face: "", wide: 3.6 },
  { face: "Alt", wide: 1, key: "right-option" }, { face: "Win", wide: 1, key: "right-command" }, { face: "Ctrl", wide: 1.2, key: "right-control" },
] : [
  { face: "fn", wide: 1, key: "fn" }, { face: "⌃", wide: 1 }, { face: "⌥", wide: 1 }, { face: "⌘", wide: 1.2 }, { face: "", wide: 3.6 },
  { face: "⌘", wide: 1.2, key: "right-command" }, { face: "⌥", wide: 1, key: "right-option" }, { face: "⌃", wide: 1, key: "right-control" },
];
const nameOf = (key: string) => (WINDOWS ? { "right-option": say("右侧 Alt", "the right Alt key"), "right-command": say("右侧 Win", "the right Windows key"), "right-control": say("右侧 Ctrl", "the right Ctrl key") } as Record<string, string> : { "right-option": say("右侧 ⌥", "the right ⌥"), "right-command": say("右侧 ⌘", "the right ⌘"), "right-control": say("右侧 ⌃", "the right ⌃"), fn: "Fn" })[key] ?? "";
const FIRST_LANGUAGES = ["zh-CN", "en-US", "yue-CN", "zh-TW", "ja-JP", "ko-KR"];
const words = (text: string) => text.split(/[,，、\n]/).map((one) => one.trim()).filter(Boolean);

export function Booth() {
  const word = signal("");
  const rows = resource(() => ({ n: changed(), word: word() }), (now) => saidWith(now.word));
  return (
    <Desk>
      <DeskBar clear title={say("语音输入", "Dictation")} note={say("在本机识别，音频不会离开这台 Mac", "Recognized on this Mac. Audio never leaves it")} />
      <View style={{ flex: 1, flexDirection: "row" }}>
        <Scroll style={{ width: 430, flexShrink: 0 }}><Controls /></Scroll>
        <View style={{ flex: 1, borderLeftWidth: 1, borderColor: page().shore }}>
          <View style={{ height: 44, paddingHorizontal: 18, gap: 8, flexDirection: "row", alignItems: "center" }}>
            <Text role="header" style={{ flex: 1, fontSize: 15, fontWeight: 600, color: page().text }}>{say("听写记录", "Dictation history")}</Text>
            <SearchBox label={say("搜索听写记录", "Search dictation history")} width={170} value={word()} onChange={word.set} />
            <If when={rows()?.length && !word()}><Act bare symbol="trash" title={say("全部删除", "Delete all")} onPress={() => perform(clear)} /></If>
          </View>
          <If when={rows()?.length} else={
            <If when={rows()}><Nothing symbol={word() ? "magnifyingglass" : "waveform"} title={word() ? say(`未找到“${word().trim()}”`, `No results for “${word().trim()}”`) : say("暂无听写记录", "No dictation history yet")} note={word() ? undefined : say("听写内容会先保存在这里。即使输入到错误的位置或未能粘贴，也可以找回", "Everything you dictate is saved here first, so you can recover it if it lands in the wrong place")} /></If>
          }>
            <List each={rows() ?? []} keyExtractor={(one) => String(one.id)} estimatedItemSize={64} contentStyle={{ paddingHorizontal: 8, paddingBottom: 18 }} style={{ flex: 1 }}>{(one) => <Line said={one()} />}</List>
          </If>
        </View>
      </View>
    </Desk>
  );
}

/** 按住键说话时，用户多半在别的应用里，Atlas 不算他在用这个工具，要他单独许一次。 */
function Tidying() {
  const using = resource(() => ai.changed(), () => ai.now().catch(() => null));
  return (
    <>
      <AiLine />
      <If when={(trouble()?.why === "background" ? null : trouble()) ?? (using() && !using()!.background ? { why: "background", message: say("还需一步：说话时你在其他应用中，请在 Atlas 的“AI”页将“语音输入”设为“在后台也可以”", "One more step: you’ll be in another app when you speak, so set Dictation to “In the background too” on the AI page in Atlas") } : null)}>
        {(why) => <View style={{ padding: 12, borderRadius: 12, backgroundColor: page().selected }}><AiTrouble error={why()} /></View>}
      </If>
    </>
  );
}

function Line(props: { said: Said }) {
  return (
    <View role="group" accessibilityLabel={props.said.text.slice(0, 80)} hoverStyle={{ backgroundColor: page().selected }} style={{ paddingLeft: 12, paddingRight: 6, paddingVertical: 9, gap: 8, borderRadius: 10, flexDirection: "row", alignItems: "center" }}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ userSelect: "text", fontSize: 14, lineHeight: 21, numberOfLines: 6, color: page().text }}>{props.said.text}</Text>
        <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{whenOf(props.said.at)}</Text>
      </View>
      <Act bare symbol="doc.on.doc" title={say("复制", "Copy")} onPress={() => perform(() => copyText(props.said.text))} />
      <Act bare symbol="xmark" title={say("删除", "Delete")} onPress={() => perform(() => forget(props.said.id))} />
    </View>
  );
}

function Controls() {
  const mics = resource(() => audio.mics().catch(() => []));
  const languages = resource(() => speech.languages().catch(() => []));
  // 打开就能先下载好，不用等到要说话时
  const model = gate();
  if (WINDOWS) void model.run(SPEECH, hearing).catch(() => {});
  cleanup(model.stop);
  const listed = () => {
    const all = languages()?.length ? languages()! : [{ id: spoken(), name: spoken() }];
    const rank = (id: string) => { const at = FIRST_LANGUAGES.indexOf(id); return at < 0 ? FIRST_LANGUAGES.length : at; };
    return [...all].sort((a, b) => rank(a.id) - rank(b.id)).map((one) => ({ value: one.id, title: one.name }));
  };
  const typed = signal("");
  const terms = () => words(now().hints);
  const add = () => {
    const more = words(typed()).filter((one) => !terms().includes(one));
    typed.set("");
    if (more.length) void perform(() => change({ hints: [...terms(), ...more].join("，") }));
  };
  const head = (text: string) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{text}</Text>;
  return (
    <View style={{ paddingHorizontal: 24, paddingTop: 6, paddingBottom: 28, gap: 24 }}>
      <If when={model.now()}><View style={{ padding: 14, borderRadius: 12, backgroundColor: page().water }}><Download of={model} /></View></If>
      <View style={{ gap: 12 }}>
        <Text style={{ fontSize: 22, lineHeight: 30, fontWeight: 700, color: page().text }}>{held() ? say(`按住${held() === "fn" ? " " : ""}${nameOf(held())} 说话，松开即可输入`, `Hold ${nameOf(held())} and speak. Release to type`) : say("使用命令或快捷键开始和结束", "Start and stop with the command or a shortcut")}</Text>
        <View role="radiogroup" accessibilityLabel={say("按住说话的按键", "Hold-to-talk key")} style={{ padding: 10, gap: 5, borderRadius: 14, flexDirection: "row", backgroundColor: page().water }}>
          <Each of={KEYS} key="index">
            {(one) => {
              const on = () => one().key !== undefined && one().key === held();
              return (
                <If when={one().key} else={<View accessible={false} style={{ flexGrow: one().wide, flexBasis: 0, height: 46, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: fade(page().text, 0.05) }}><Text style={{ fontSize: 14, color: fade(page().text, 0.3) }}>{one().face}</Text></View>}>
                  <View
                    role="radio" accessibilityLabel={nameOf(one().key!)} accessibilityState={{ checked: on() }}
                    onPress={() => void perform(() => change({ key: on() ? "" : one().key! }))}
                    hoverStyle={on() ? undefined : { backgroundColor: page().selected }}
                    style={{ flexGrow: one().wide, flexBasis: 0, height: 46, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: on() ? accent() : page().panel, boxShadow: on() ? "none" : `0 0 0 1px ${page().shore}, 0 2px 0 ${fade(page().text, 0.12)}` }}
                  >
                    <Text style={{ fontSize: 15, fontWeight: 600, color: on() ? inkOn(accent()) : page().text }}>{one().face}</Text>
                  </View>
                </If>
              );
            }}
          </Each>
        </View>
        <Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{held() ? say("需要长时间说话时，连按两下即可松手，再按一下结束。按 Esc 取消。点击其他亮起的按键可更换，再次点击当前按键可停用", "For longer dictation, press the key twice to go hands-free, then once more to finish. Press Esc to cancel. Click another raised key to switch, or click the current one again to turn it off") : say("点击一个按键，之后按住它即可说话", "Click a key, then hold it whenever you want to speak")}</Text>
        <If when={WINDOWS && held() === "right-option"}><Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{say("如果你用右侧 Alt（AltGr）输入特殊字符，仍可正常输入，也可以改用右侧 Ctrl", "If you use the right Alt key (AltGr) for special characters, it still works, or you can choose the right Ctrl key instead")}</Text></If>
      </View>
      <View>
        <SettingRow title={say("语音语言", "Spoken language")}><Device label={say("语音语言", "Spoken language")} value={spoken()} options={listed()} onChange={(language) => void perform(() => change({ language }))} /></SettingRow>
        <SettingRow title={say("麦克风", "Microphone")} note={now().mic ? null : WINDOWS ? say("连接蓝牙耳机时使用电脑自带的麦克风，声音更清晰", "With Bluetooth headphones, your PC’s own microphone is used for clearer sound") : say("连接蓝牙耳机时使用 Mac 自带的麦克风，声音更清晰", "With Bluetooth headphones, your Mac’s own microphone is used for clearer sound")}><Device label={say("麦克风", "Microphone")} value={now().mic} options={[{ value: "", title: say("自动", "Automatic") }, ...(mics() ?? []).map((one) => ({ value: one.id, title: one.name }))]} onChange={(mic) => void perform(() => change({ mic }))} /></SettingRow>
        <SettingRow title={say("说话时显示悬浮条", "Show the floating bar while listening")} note={say("显示识别出的文字，可以拖到其他位置", "Shows the recognized text. Drag it anywhere")}><Toggle bare label={say("说话时显示悬浮条", "Show the floating bar while listening")} value={now().pill} onChange={(pill) => void perform(() => change({ pill }))} /></SettingRow>
        <SettingRow title={say("说完用 AI 整理", "Tidy up with AI")} note={say("去除“嗯”等口头语和重复的部分，并补全标点，不改变原意。文字会发送到你连接的 AI 服务，音频不会。需要几秒；未能整理时按原话输入", "Removes filler and false starts and fixes punctuation, without changing the meaning. Your words are sent to the AI service you connected, but never the audio. It takes a few seconds. If it fails, your words are typed as spoken")}><Toggle bare label={say("说完用 AI 整理", "Tidy up with AI")} value={now().tidy} onChange={(tidy) => void perform(() => change({ tidy }))} /></SettingRow>
        <If when={now().tidy}><Tidying /></If>
      </View>
      <View style={{ gap: 10 }}>
        {head(say("常用的人名和术语", "Names and terms you use"))}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
          <Each of={terms()} key={(one) => one}>
            {(one) => (
              <View style={{ height: 28, paddingLeft: 11, paddingRight: 3, gap: 3, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: page().selected }}>
                <Text style={{ maxWidth: 200, fontSize: 13, numberOfLines: 1, color: page().text }}>{one()}</Text>
                <View role="button" accessibilityLabel={say(`移除 ${one()}`, `Remove ${one()}`)} onPress={() => void perform(() => change({ hints: terms().filter((x) => x !== one()).join("，") }))} hoverStyle={{ backgroundColor: page().shore }} style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" }}><Symbol name="xmark" size={8} color={page().sub} /></View>
              </View>
            )}
          </Each>
        </View>
        <Input testID="terms" autoCorrect={false} accessibilityLabel={say("添加词语", "Add a term")} placeholder={say("输入词语，按回车添加。听写时会优先识别", "Type a term and press Return. Dictation favors these")} value={typed()} onChange={({ value }) => typed.set(value)} onSubmit={add} onBlur={add} style={{ height: 34, paddingHorizontal: 12, borderRadius: 10, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().water }} />
      </View>
      <View style={{ gap: 10 }}>
        <View style={{ gap: 3 }}>
          {head(say("经常识别错误的词", "Words it often gets wrong"))}
          <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("添加一次，之后每次自动更正", "Add a word once and it’s corrected every time")}</Text>
        </View>
        <FixTable fixes={fixes()} onChange={(next) => perform(() => changeFixes(next))} />
      </View>
      <View style={{ gap: 4 }}>{head(say("快捷键", "Shortcuts"))}<Shortcuts /></View>
    </View>
  );
}
