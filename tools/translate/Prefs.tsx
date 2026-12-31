// 翻译的设置，自己一个窗口，翻译台上的译文还看得见。翻成什么、用谁翻、怎么翻、快捷键。
import { accent, Act, AiLine, BAR, changeSetting, Desk, fade, inkOn, Looks, openInAtlas, page, perform, say, setting, SettingGroup, SettingRow, Shortcuts, Toggle } from "atlas-sdk";
import { cleanup, Scroll, signal, Text, View } from "nsh";
import { Input, TitleBar } from "nsh/base";
import { Device } from "../shared/Device";
import { keepKey } from "./deepl";
import { aim, change, type Engine, type FIRST, languageOf, nameOf, now, translate } from "./engine";
import { Tongue } from "./Paper";

const ALL: Engine[] = ["system", "deepl", "ai"];
const save = (next: Partial<typeof FIRST>) => void perform(() => change(next));

export function Prefs() {
  const on = () => now().engines;
  /** 开着的按用户排的先后，关着的在后面。 */
  const engines = () => [...on(), ...ALL.filter((one) => !on().includes(one))];
  const picking = signal<"mine" | "other" | null>(null);
  const flip = (key: "history" | "popped" | "join" | "all", title: string, note?: string) => (
    <SettingRow title={title} note={note}><Toggle bare label={title} value={now()[key]} onChange={(value) => save({ [key]: value })} /></SettingRow>
  );
  return (
    <Desk>
      <TitleBar style={{ height: BAR, paddingLeft: 98, paddingRight: 16, alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{say("翻译设置", "Translation settings")}</Text>
        <Act title={say("权限和卸载", "Permissions and uninstall")} symbol="arrow.up.forward" onPress={openInAtlas} />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 6, paddingBottom: 30, gap: 26 }}>
          <SettingGroup title={say("翻成什么", "Languages")}>
            <SettingRow title={say("平时翻成", "Usually translate to")}><Tongue pill label={say("平时翻成", "Usually translate to")} title={languageOf(now().mine)} value={now().mine} open={picking() === "mine"} toggle={(open) => picking.set(open ? "mine" : null)} choose={(mine) => void perform(() => aim(mine))} /></SettingRow>
            <SettingRow title={say(`原文已经是${languageOf(now().mine)}，就翻成`, `If it’s already ${languageOf(now().mine)}, translate to`)}>
              <Tongue pill label={say("原文就是它时，翻成", "If it’s already that, translate to")} title={languageOf(now().other)} value={now().other} without={now().mine} open={picking() === "other"} toggle={(open) => picking.set(open ? "other" : null)} choose={(other) => save({ other })} />
            </SettingRow>
          </SettingGroup>
          <View style={{ gap: 6 }}>
            <SettingGroup title={say("用谁翻", "Engines")}><Each of={engines()} key={(one) => one}>{(one, n) => <Line engine={one()} at={on().indexOf(one())} first={n() === 0} />}</Each></SettingGroup>
            <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("先给你看排第一的，“翻译并替换”和截屏翻译也用它", "The first one is shown first. “Translate and replace” and screen translation use it too")}</Text>
          </View>
          <SettingGroup title={say("怎么翻", "Translating")}>
            {flip("join", say("接上断开的行", "Join broken lines"), say("从 PDF 复制的半句话接成一段再翻。列表、代码和空行不动", "Text copied from a PDF is put back into paragraphs first. Lists, code and blank lines stay"))}
            <If when={on().length > 1}>{flip("all", say("开着的几家一起翻", "Run every engine at once"), say("不开就只翻正在看的那家，别的点了才翻，省额度", "When off, only the one you’re looking at runs, which saves quota"))}</If>
          </SettingGroup>
          <SettingGroup title={say("历史", "History")}>
            {flip("history", say("记下翻过的", "Keep a history"), say("只存在这台电脑上，加密。关掉以后不再记，已经有的要自己清空", "Stored on this computer only, encrypted. Turning it off stops new entries; clear the old ones yourself"))}
            <If when={now().history}>{flip("popped", say("小窗里翻的也记", "Include the small window"), say("选中文字按快捷键翻的句子。单词不记，想留就收藏", "Sentences you translate with the shortcut. Single words aren’t kept unless you star them"))}</If>
          </SettingGroup>
          <SettingGroup title={say("快捷键", "Shortcuts")}>
            <Shortcuts only={["translate", "shot", "look", "replace", "desk"]} />
            <SettingRow title={say("译文出现在", "Show it")} note={say("放在侧边的能一直开着。从 Atlas 搜索面板打开时，总是在面板里看", "The one at the side can stay open. Opened from the Atlas panel, it always shows there")}>
              <Device label={say("译文出现在", "Show it")} value={setting<string>("look")} options={[{ value: "caret", title: say("光标旁边", "By the cursor") }, { value: "side", title: say("屏幕侧边", "At the side") }, { value: "panel", title: say("搜索面板里", "In the Atlas panel") }]} onChange={(look) => perform(() => changeSetting("look", look))} />
            </SettingRow>
          </SettingGroup>
          <View style={{ gap: 10 }}><Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("样子", "Look")}</Text><Looks width={118} /></View>
        </View>
      </Scroll>
    </Desk>
  );
}

const NOTES: Record<Engine, () => string> = {
  system: () => say("在本机翻，不联网。第一次用某种语言要先下载", "Runs on this Mac, offline. Each language downloads once"),
  deepl: () => say("文字会发给 DeepL，要自己的密钥", "Your text goes to DeepL. Needs your own key"),
  ai: () => say("用你在 Atlas 里接好的 AI，长句子更通顺。文字会发给它", "Uses the AI you connected in Atlas, and handles long sentences better. Your text goes to it"),
};
/** 一个引擎，一行。`at` 是排第几，关着的是 -1。 */
function Line(props: { engine: Engine; at: number; first: boolean }) {
  const { engine } = props;
  const tried = signal<{ text: string } | "going" | null>(null);
  const on = () => props.at >= 0;
  const name = () => (engine === "ai" ? "AI" : nameOf(engine));
  const ready = () => engine !== "deepl" || now().deepl !== "";
  const turn = (to: boolean) => save({ engines: to ? [...now().engines, engine] : now().engines.filter((one) => one !== engine) });
  const test = async () => {
    tried.set("going");
    const from = Date.now();
    // 用一句不是目标语言的话试
    const text = now().mine.startsWith("en") ? "今天天气真好，我们去散步吧。" : "The weather is lovely today. Let’s go for a walk.";
    const seconds = () => ((Date.now() - from) / 1000).toFixed(1);
    await translate(engine, text, now().mine, { download: true }).done.then((made) => tried.set({ text: say(`${made.text}（${seconds()} 秒）`, `${made.text} (${seconds()} s)`) }), (error: Error) => tried.set({ text: error.message }));
  };
  return (
    <View role="group" accessibilityLabel={name()} style={{ paddingVertical: 12, gap: 10, borderTopWidth: props.first ? 0 : 1, borderColor: page().shore }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: props.at === 0 ? accent() : page().selected }}>
          <Text style={{ fontSize: 12, fontWeight: 700, color: props.at === 0 ? inkOn(accent()) : fade(page().text, on() ? 1 : 0.5) }}>{on() ? String(props.at + 1) : ""}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{name()}</Text>
          <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{NOTES[engine]()}</Text>
        </View>
        <Toggle bare label={name()} value={on()} onChange={turn} />
      </View>
      <If when={on()}>
        <View style={{ paddingLeft: 36, gap: 8 }}>
          <If when={engine === "deepl"}>
            <Key changed={() => tried.set(null)} />
          </If>
          <If when={engine === "ai"}><AiLine note={say("用它那个快的模型。换一家只影响翻译", "Uses its fast model. Changing it here only affects translation")} /></If>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Act title={say("试一句", "Try it")} disabled={!ready() || tried() === "going"} onPress={test} />
            <If when={props.at > 0}><Act title={say("排到第一", "Make first")} onPress={() => save({ engines: [engine, ...now().engines.filter((one) => one !== engine)] })} /></If>
            <Text accessibilityLiveRegion="polite" style={{ flex: 1, fontSize: 12, lineHeight: 17, numberOfLines: 3, color: page().sub }}>{tried() === "going" ? say("正在翻", "Translating") : ((tried() as { text: string } | null)?.text ?? "")}</Text>
          </View>
        </View>
      </If>
    </View>
  );
}
/** DeepL 的密钥。存好以后只说“存好了”，工具自己也读不出来。 */
function Key(props: { changed: () => void }) {
  const typed = signal("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const keep = async () => {
    clearTimeout(timer);
    const key = typed().trim();
    if (!key) return;
    typed.set("");
    await change({ deepl: await keepKey(key) });
  };
  // 粘贴完自己存；一个字一个字打的，离开这一格再存
  const put = (value: string) => {
    const pasted = value.length - typed().length > 8;
    typed.set(value);
    props.changed();
    clearTimeout(timer);
    if (pasted) timer = setTimeout(() => void perform(keep), 300);
  };
  cleanup(() => void perform(keep));
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Input accessibilityLabel={say("DeepL 的密钥", "DeepL key")} placeholder={now().deepl ? say("存好了。要换就在这里填新的", "Saved. Type here to replace it") : say("粘贴密钥", "Paste your key")} autoCorrect={false} autoCapitalize="none" masked value={typed()} onChange={({ value }) => put(value)} onSubmit={() => void perform(keep)} onBlur={() => void perform(keep)} style={{ flex: 1, height: 30, paddingHorizontal: 10, borderRadius: 8, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }} />
      <If when={now().deepl}><Act title={say("去掉", "Remove")} onPress={() => perform(async () => { props.changed(); await change({ deepl: await keepKey("") }); })} /></If>
    </View>
  );
}
