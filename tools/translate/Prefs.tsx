// 翻译的设置，自己一个窗口，翻译台上的译文还看得见。翻成什么、用谁翻、怎么翻、快捷键。
import { accent, Act, AiLine, BAR, changeSetting, Desk, fade, inkOn, Looks, openInAtlas, page, perform, say, setting, SettingGroup, SettingRow, Shortcuts, Toggle } from "atlas-sdk";
import { cleanup, Scroll, signal, Text, View } from "nsh";
import { Input, TitleBar } from "nsh/base";
import { Device } from "../shared/Device";
import { WINDOWS } from "../shared/models";
import { keepKey } from "./deepl";
import { aim, change, doing, type Engine, type FIRST, languageOf, nameOf, now, translate, type Trouble } from "./engine";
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
          <SettingGroup title={say("语言", "Languages")}>
            <SettingRow title={say("默认翻译为", "Translate to by default")}><Tongue pill label={say("默认翻译为", "Translate to by default")} title={languageOf(now().mine)} value={now().mine} open={picking() === "mine"} toggle={(open) => picking.set(open ? "mine" : null)} choose={(mine) => void perform(() => aim(mine))} /></SettingRow>
            <SettingRow title={say(`原文为${languageOf(now().mine)}时，翻译为`, `If it’s already ${languageOf(now().mine)}, translate to`)}>
              <Tongue pill label={say("原文为该语言时，翻译为", "If it’s already that language, translate to")} title={languageOf(now().other)} value={now().other} without={now().mine} open={picking() === "other"} toggle={(open) => picking.set(open ? "other" : null)} choose={(other) => save({ other })} />
            </SettingRow>
          </SettingGroup>
          <View style={{ gap: 6 }}>
            <SettingGroup title={say("翻译引擎", "Engines")}><Each of={engines()} key={(one) => one}>{(one, n) => <Line engine={one()} at={on().indexOf(one())} first={n() === 0} />}</Each></SettingGroup>
            <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("优先显示第一个引擎的结果，“翻译并替换”和屏幕翻译也使用它", "The first engine’s result is shown first. “Translate and replace” and screen translation use it too")}</Text>
          </View>
          <SettingGroup title={say("翻译方式", "Translating")}>
            {flip("join", say("合并断行", "Join broken lines"), say("将从 PDF 复制的断行文字合并成段再翻译。列表、代码和空行保持不变", "Joins broken lines copied from a PDF into paragraphs before translating. Lists, code and blank lines stay as they are"))}
            <If when={on().length > 1}>{flip("all", say("同时使用所有已开启的引擎", "Use all engines at once"), say("关闭后，仅使用当前查看的引擎，其他引擎点击后才翻译，可节省额度", "When off, only the engine you’re viewing runs, and others run when you click them. This saves quota"))}</If>
          </SettingGroup>
          <SettingGroup title={say("历史", "History")}>
            {flip("history", say("保存翻译历史", "Keep history"), say("仅加密保存在这台电脑上。关闭后不再记录，已有记录需要手动清空", "Encrypted and stored only on this computer. Turning it off stops new entries. Clear existing ones yourself"))}
            <If when={now().history}>{flip("popped", say("包括小窗中的翻译", "Include the small window"), say("选中文字后按快捷键翻译的句子。单词不会记录，可通过收藏保留", "Sentences you translate with the shortcut. Single words aren’t kept unless you star them"))}</If>
          </SettingGroup>
          <SettingGroup title={say("快捷键", "Shortcuts")}>
            <Shortcuts only={["translate", "shot", ...(WINDOWS ? [] : ["look"]), "replace", "desk"]} />
            <SettingRow title={say("译文显示位置", "Show translation")} note={say("屏幕侧边的窗口可保持打开。从 Atlas 搜索面板打开时，始终在面板中显示", "The one at the side can stay open. When opened from the Atlas panel, it always shows there")}>
              <Device label={say("译文显示位置", "Show translation")} value={setting<string>("look")} options={[{ value: "caret", title: say("光标旁", "By the cursor") }, { value: "side", title: say("屏幕侧边", "At the side") }, { value: "panel", title: say("搜索面板中", "In the Atlas panel") }]} onChange={(look) => perform(() => changeSetting("look", look))} />
            </SettingRow>
          </SettingGroup>
          <View style={{ gap: 10 }}><Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("样式", "Look")}</Text><Looks width={118} /></View>
        </View>
      </Scroll>
    </Desk>
  );
}

const NOTES: Record<Engine, () => string> = {
  system: () => WINDOWS ? say("在本机翻译，无需联网，目前只支持中文和英文互译。首次使用需要下载模型，每个方向约 80–120 MB", "Translates on this PC, offline. Only Chinese and English for now. Each direction needs a one-time download of about 80–120 MB") : say("在本机翻译，无需联网。首次使用某种语言需要先下载", "Translates on this Mac, offline. Each language needs a one-time download"),
  deepl: () => say("文字会发送给 DeepL，需要你自己的密钥", "Your text is sent to DeepL. Needs your own key"),
  ai: () => say("使用你在 Atlas 中连接的 AI，长句更通顺。文字会发送给该服务", "Uses the AI you connected in Atlas, and handles long sentences better. Your text is sent to that service"),
};
/** 一个引擎，一行。`at` 是排第几，关着的是 -1。 */
function Line(props: { engine: Engine; at: number; first: boolean }) {
  const { engine } = props;
  const tried = signal<{ text: string; /** 要先下载。 */ fetch?: boolean } | { going: string } | null>(null);
  const on = () => props.at >= 0;
  const name = () => (engine === "ai" ? "AI" : nameOf(engine));
  const ready = () => engine !== "deepl" || now().deepl !== "";
  const turn = (to: boolean) => save({ engines: to ? [...now().engines, engine] : now().engines.filter((one) => one !== engine) });
  const going = () => { const one = tried(); return one && "going" in one ? one.going : ""; };
  const said = () => { const one = tried(); return one && "text" in one ? one : undefined; };
  /** Mac 上由系统问要不要下语言包；Windows 上先试，没下载过的点了“下载”再来。 */
  const test = async (download: boolean) => {
    tried.set({ going: say("正在翻译", "Translating") });
    const from = Date.now();
    // 用一句不是目标语言的话试
    const text = now().mine.startsWith("en") ? "今天天气真好，我们去散步吧。" : "The weather is lovely today. Let’s go for a walk.";
    const seconds = () => ((Date.now() - from) / 1000).toFixed(1);
    await translate(engine, text, now().mine, { download, hear: (one) => { if (one.loading !== undefined) tried.set({ going: doing({ ...one, state: "going" }) }); } }).done.then((made) => tried.set({ text: say(`${made.text}（${seconds()} 秒）`, `${made.text} (${seconds()} s)`) }), (error: Trouble) => tried.set({ text: error.message, fetch: error.why === "download" }));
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
          <If when={engine === "ai"}><AiLine note={say("使用该服务的快速模型。在此更换仅影响翻译", "Uses the service’s fast model. Changing it here affects only translation")} /></If>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Act title={said()?.fetch ? say("下载", "Download") : say("测试", "Test")} disabled={!ready() || going() !== ""} onPress={() => test(!WINDOWS || said()?.fetch === true)} />
            <If when={props.at > 0}><Act title={say("移到首位", "Move to first")} onPress={() => save({ engines: [engine, ...now().engines.filter((one) => one !== engine)] })} /></If>
            <Text accessibilityLiveRegion="polite" style={{ flex: 1, fontSize: 12, lineHeight: 17, numberOfLines: 3, color: page().sub }}>{going() || said()?.text || ""}</Text>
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
      <Input accessibilityLabel={say("DeepL 密钥", "DeepL key")} placeholder={now().deepl ? say("已保存。如需更换，请在此输入新密钥", "Saved. Enter a new key here to replace it") : say("粘贴密钥", "Paste key")} autoCorrect={false} autoCapitalize="none" masked value={typed()} onChange={({ value }) => put(value)} onSubmit={() => void perform(keep)} onBlur={() => void perform(keep)} style={{ flex: 1, height: 30, paddingHorizontal: 10, borderRadius: 8, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }} />
      <If when={now().deepl}><Act title={say("移除", "Remove")} onPress={() => perform(async () => { props.changed(); await change({ deepl: await keepKey("") }); })} /></If>
    </View>
  );
}
