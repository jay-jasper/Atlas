// 录音间：左边是键盘最下面那一排，点哪个键就按住哪个键说话；右边是说过的话。
import { accent, Act, ai, AiLine, AiTrouble, copyText, Desk, DeskBar, fade, inkOn, Nothing, page, perform, program, say, SearchBox, SettingRow, Shortcuts, Symbol, Toggle } from "atlas-sdk";
import { List, resource, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Device } from "../shared/Device";
import { FixTable } from "../shared/FixTable";
import { change, changeFixes, clear, fixes, forget, now, type Said, saidWith, spoken, trouble, whenOf } from "./voice";

/** 键盘最下面一排，从左到右。有 `key` 的能选。 */
const KEYS: { face: string; wide: number; key?: string }[] = [
  { face: "fn", wide: 1, key: "fn" }, { face: "⌃", wide: 1 }, { face: "⌥", wide: 1 }, { face: "⌘", wide: 1.2 }, { face: "", wide: 3.6 },
  { face: "⌘", wide: 1.2, key: "right-command" }, { face: "⌥", wide: 1, key: "right-option" }, { face: "⌃", wide: 1, key: "right-control" },
];
const nameOf = (key: string) => ({ "right-option": say("右边的 ⌥", "the right ⌥"), "right-command": say("右边的 ⌘", "the right ⌘"), "right-control": say("右边的 ⌃", "the right ⌃"), fn: "Fn" })[key] ?? "";
const FIRST_LANGUAGES = ["zh-CN", "en-US", "yue-CN", "zh-TW", "ja-JP", "ko-KR"];
const words = (text: string) => text.split(/[,，、\n]/).map((one) => one.trim()).filter(Boolean);

export function Booth() {
  const word = signal("");
  const rows = resource(() => saidWith(word()));
  return (
    <Desk>
      <DeskBar clear title={say("语音输入", "Dictation")} note={say("在本机听写，声音不离开这台电脑", "Recognized on this Mac. Audio never leaves it")} />
      <View style={{ flex: 1, flexDirection: "row" }}>
        <Scroll style={{ width: 430, flexShrink: 0 }}><Controls /></Scroll>
        <View style={{ flex: 1, borderLeftWidth: 1, borderColor: page().shore }}>
          <View style={{ height: 44, paddingHorizontal: 18, gap: 8, flexDirection: "row", alignItems: "center" }}>
            <Text role="header" style={{ flex: 1, fontSize: 15, fontWeight: 600, color: page().text }}>{say("说过的话", "What you said")}</Text>
            <SearchBox label={say("找说过的话", "Search")} width={170} value={word()} onChange={word.set} />
            <If when={rows()?.length && !word()}><Act bare symbol="trash" title={say("全部删除", "Delete all")} onPress={() => perform(clear)} /></If>
          </View>
          <If when={rows()?.length} else={
            <If when={rows()}><Nothing symbol={word() ? "magnifyingglass" : "waveform"} title={word() ? say(`没有“${word().trim()}”`, `No results for “${word().trim()}”`) : say("还没有说过", "Nothing yet")} note={word() ? undefined : say("说过的字都会先存在这里。打错地方、没贴进去，也找得回来", "Everything you say is kept here first, so you can get it back if it lands in the wrong place")} /></If>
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
      <If when={(trouble()?.why === "background" ? null : trouble()) ?? (using() && !using()!.background ? { why: "background", message: say("还差一步：说话时你在别的应用里，要在 Atlas 的“AI”页把“语音输入”设成“在后台也可以”", "One more step: you’ll be in another app when you talk, so set Dictation to “In the background too” on Atlas’s AI page") } : null)}>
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
  const mics = resource(() => program.json<{ id: string; name: string }[]>("dictation", ["mics"]).catch(() => []));
  const languages = resource(() => program.json<{ id: string; name: string }[]>("dictation", ["languages"]).catch(() => []));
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
      <View style={{ gap: 12 }}>
        <Text style={{ fontSize: 22, lineHeight: 30, fontWeight: 700, color: page().text }}>{now().key ? say(`按住${nameOf(now().key)} 说话，松开就打出来`, `Hold ${nameOf(now().key)} and talk. Let go to type`) : say("用命令或快捷键开始和结束", "Start and stop with the command or a shortcut")}</Text>
        <View role="radiogroup" accessibilityLabel={say("按住哪个键说话", "Hold to talk")} style={{ padding: 10, gap: 5, borderRadius: 14, flexDirection: "row", backgroundColor: page().water }}>
          <Each of={KEYS} key="index">
            {(one) => {
              const on = () => one().key !== undefined && one().key === now().key;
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
        <Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{now().key ? say("说得长就连按两下，不用一直按着，再按一下结束。按 Esc 取消。上面亮着的键都能选，再点一下是不用", "For longer dictation, press it twice to keep listening hands-free, then once more to finish. Esc cancels. Pick any of the raised keys, or click the chosen one again to use none") : say("点一个键，以后按住它就能说", "Click a key to hold it while you talk")}</Text>
      </View>
      <View>
        <SettingRow title={say("说的是", "Spoken language")}><Device label={say("说的是", "Spoken language")} value={spoken()} options={listed()} onChange={(language) => void perform(() => change({ language }))} /></SettingRow>
        <SettingRow title={say("麦克风", "Microphone")} note={now().mic ? null : say("连着蓝牙耳机时用电脑的，听得更清楚", "Uses the Mac’s own with Bluetooth headsets, for clearer sound")}><Device label={say("麦克风", "Microphone")} value={now().mic} options={[{ value: "", title: say("自动", "Automatic") }, ...(mics() ?? []).map((one) => ({ value: one.id, title: one.name }))]} onChange={(mic) => void perform(() => change({ mic }))} /></SettingRow>
        <SettingRow title={say("说话时显示小条", "Show the bar while listening")} note={say("能看到听成了什么，可以拖到别处", "Shows what is being heard. Drag it anywhere")}><Toggle bare label={say("说话时显示小条", "Show the bar while listening")} value={now().pill} onChange={(pill) => void perform(() => change({ pill }))} /></SettingRow>
        <SettingRow title={say("说完用 AI 整理", "Tidy up with AI")} note={say("去掉“嗯”和说错重说的，补好标点，意思不变。字会发给你接的 AI，声音不会。慢几秒，没整理成就照原话打", "Removes filler and false starts and fixes punctuation, without changing the meaning. Your words go to the AI you connected, never the audio. Takes a few seconds; if it fails, your words are typed as spoken")}><Toggle bare label={say("说完用 AI 整理", "Tidy up with AI")} value={now().tidy} onChange={(tidy) => void perform(() => change({ tidy }))} /></SettingRow>
        <If when={now().tidy}><Tidying /></If>
      </View>
      <View style={{ gap: 10 }}>
        {head(say("常说的人名、术语", "Names and terms you use"))}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
          <Each of={terms()} key={(one) => one}>
            {(one) => (
              <View style={{ height: 28, paddingLeft: 11, paddingRight: 3, gap: 3, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: page().selected }}>
                <Text style={{ maxWidth: 200, fontSize: 13, numberOfLines: 1, color: page().text }}>{one()}</Text>
                <View role="button" accessibilityLabel={say(`去掉 ${one()}`, `Remove ${one()}`)} onPress={() => void perform(() => change({ hints: terms().filter((x) => x !== one()).join("，") }))} hoverStyle={{ backgroundColor: page().shore }} style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" }}><Symbol name="xmark" size={8} color={page().sub} /></View>
              </View>
            )}
          </Each>
        </View>
        <Input testID="terms" autoCorrect={false} accessibilityLabel={say("加一个词", "Add a term")} placeholder={say("写一个，回车加上。听写时会往这些字上靠", "Type one and press Return. Dictation leans towards these")} value={typed()} onChange={({ value }) => typed.set(value)} onSubmit={add} onBlur={add} style={{ height: 34, paddingHorizontal: 12, borderRadius: 10, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().water }} />
      </View>
      <View style={{ gap: 10 }}>
        <View style={{ gap: 3 }}>
          {head(say("总听错的词", "Words it keeps getting wrong"))}
          <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("写一次，以后每次都改对", "Add it once and it’s corrected every time")}</Text>
        </View>
        <FixTable fixes={fixes()} onChange={(next) => perform(() => changeFixes(next))} />
      </View>
      <View style={{ gap: 4 }}>{head(say("快捷键", "Shortcuts"))}<Shortcuts /></View>
    </View>
  );
}
