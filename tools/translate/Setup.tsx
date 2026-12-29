// 翻译的设置，写在右边那页稿纸上：先是一句话说清翻成什么，再是按先后排的引擎，每个都能当场试。
import { accent, Act, changeSetting, fade, inkOn, page, perform, say, setting, SettingRow, Shortcuts, Toggle } from "atlas-sdk";
import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Device } from "../shared/Device";
import { LANGUAGES } from "../shared/languages";
import { type Engine, FIRST, go, languageOf, nameOf, now, options } from "./engine";

const ALL: Engine[] = ["system", "deepl", "ai"];
const change = (next: Partial<typeof FIRST>) => void perform(() => options.set({ ...FIRST, ...options(), ...next }));

export function Setup() {
  const on = () => now().engines;
  /** 开着的按用户排的先后，关着的在后面。 */
  const engines = () => [...on(), ...ALL.filter((one) => !on().includes(one))];
  const title = (text: string) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{text}</Text>;
  return (
    <View style={{ gap: 26 }}>
      <View style={{ gap: 10 }}>
        {title(say("翻成什么", "Languages"))}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Say>{say("平时翻成", "Usually into")}</Say>
          <Device label={say("平时翻成", "Usually translate to")} value={now().mine} options={LANGUAGES} onChange={(mine) => change({ mine })} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Say>{say(`原文已经是${languageOf(now().mine)}，就翻成`, `If it’s already ${languageOf(now().mine)}, into`)}</Say>
          <Device label={say("原文就是它时，翻成", "If it’s already that, translate to")} value={now().other} options={LANGUAGES} onChange={(other) => change({ other })} />
        </View>
      </View>
      <View style={{ gap: 10 }}>
        {title(say("用谁翻", "Engines"))}
        <Text style={{ marginTop: -4, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("排第一的先给你看，“翻译并替换”也用它。别的在译文上面切换", "The first one is shown to you and used by “Translate and replace”. Switch to the others above the translation")}</Text>
        <Each of={engines()} key={(one) => one}>{(one) => <Card engine={one()} at={on().indexOf(one())} />}</Each>
      </View>
      <SettingRow title={say("记下翻过的", "Keep a history")} note={say("只存在这台电脑上，加密。关掉以后不再记，已经有的要自己清空", "Stored on this computer only, encrypted. Turning it off stops new entries; clear the old ones yourself")}>
        <Toggle bare label={say("记下翻过的", "Keep a history")} value={now().history} onChange={(history) => change({ history })} />
      </SettingRow>
      <View style={{ gap: 4 }}>
        {title(say("快捷键", "Shortcuts"))}
        <Shortcuts only={["translate", "shot", "look", "replace", "desk"]} />
        <SettingRow title={say("译文出现在", "Show it")} note={say("放在侧边的能一直开着。从 Atlas 搜索面板打开时，总是在面板里看", "The one at the side can stay open. Opened from the Atlas panel, it always shows there")}>
          <Device label={say("译文出现在", "Show it")} value={setting<string>("look")} options={[{ value: "caret", title: say("光标旁边", "By the cursor") }, { value: "side", title: say("屏幕侧边", "At the side") }, { value: "panel", title: say("搜索面板里", "In the Atlas panel") }]} onChange={(look) => perform(() => changeSetting("look", look))} />
        </SettingRow>
      </View>
    </View>
  );
}
const Say = (props: { children: string }) => <Text style={{ fontSize: 14, color: page().text }}>{props.children}</Text>;

const NOTES: Record<Engine, () => string> = {
  system: () => say("在本机翻，不联网。第一次用某种语言要先下载", "Runs on this Mac, offline. Each language downloads once"),
  deepl: () => say("文字会发给 DeepL，要自己的密钥", "Your text goes to DeepL. Needs your own key"),
  ai: () => say("OpenAI 格式的都行，也可以是本机的 Ollama。文字会发到你填的地址", "Anything that speaks the OpenAI format, including Ollama on this Mac. Your text goes to the address you enter"),
};
/** 一个引擎。`at` 是排第几，关着的是 -1。 */
function Card(props: { engine: Engine; at: number }) {
  const { engine } = props;
  const tried = signal<{ text: string } | "going" | null>(null);
  const on = () => props.at >= 0;
  const name = () => (engine === "ai" ? say("自己的 AI 接口", "Your own AI service") : nameOf(engine));
  const ready = () => engine === "system" || (engine === "deepl" ? now().deepl !== "" : now().base !== "" && now().model !== "");
  const turn = (to: boolean) => change({ engines: to ? [...now().engines, engine] : now().engines.filter((one) => one !== engine) });
  const first = () => change({ engines: [engine, ...now().engines.filter((one) => one !== engine)] });
  const test = async () => {
    tried.set("going");
    const from = Date.now();
    // 用一句不是目标语言的话试
    const text = now().mine.startsWith("en") ? "今天天气真好，我们去散步吧。" : "The weather is lovely today. Let’s go for a walk.";
    const seconds = () => ((Date.now() - from) / 1000).toFixed(1);
    await go(engine, text, now().mine).then((made) => tried.set({ text: say(`${made.text}（${seconds()} 秒）`, `${made.text} (${seconds()} s)`) }), (error: Error) => tried.set({ text: error.message }));
  };
  const field = (label: string, value: string, set: (value: string) => void, more: { secret?: boolean; hint?: string } = {}) => (
    <View style={{ gap: 5 }}>
      <Text style={{ fontSize: 12, color: page().sub }}>{label}</Text>
      <Input accessibilityLabel={label} autoCorrect={false} autoCapitalize="none" masked={more.secret} placeholder={more.hint} value={value} onChange={(e) => { tried.set(null); set(e.value); }} style={{ height: 32, paddingHorizontal: 10, borderRadius: 8, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }} />
    </View>
  );
  return (
    <View role="group" accessibilityLabel={name()} style={{ padding: 14, gap: 12, borderRadius: 14, backgroundColor: page().panel, opacity: on() ? 1 : 0.85, boxShadow: `0 0 0 1px ${on() && props.at === 0 ? fade(accent(), 0.6) : page().shore}` }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: on() ? accent() : page().selected }}>
          <Text style={{ fontSize: 12, fontWeight: 700, color: on() ? inkOn(accent()) : page().sub }}>{on() ? String(props.at + 1) : "–"}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 14, fontWeight: 600, color: page().text }}>{name()}</Text>
          <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{NOTES[engine]()}</Text>
        </View>
        <Toggle bare label={name()} value={on()} onChange={turn} />
      </View>
      <If when={on() && engine === "deepl"}>{field(say("密钥", "Key"), now().deepl, (deepl) => change({ deepl }), { secret: true })}</If>
      <If when={on() && engine === "ai"}>
        <View style={{ gap: 10 }}>
          {field(say("接口地址", "Address"), now().base, (base) => change({ base }), { hint: "http://localhost:11434/v1" })}
          {field(say("模型", "Model"), now().model, (model) => change({ model }))}
          {field(say("密钥，本机的不用填", "Key, not needed for local models"), now().key, (key) => change({ key }), { secret: true })}
        </View>
      </If>
      <If when={on()}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Act title={say("试一句", "Try it")} disabled={!ready() || tried() === "going"} onPress={test} />
          <If when={props.at > 0}><Act title={say("排到第一", "Make first")} onPress={first} /></If>
          <Text accessibilityLiveRegion="polite" style={{ flex: 1, fontSize: 12, lineHeight: 17, numberOfLines: 3, color: page().sub }}>{tried() === "going" ? say("正在翻", "Translating") : ((tried() as { text: string } | null)?.text ?? (ready() ? "" : say("填好了才能试", "Fill in the fields to try it")))}</Text>
        </View>
      </If>
    </View>
  );
}
