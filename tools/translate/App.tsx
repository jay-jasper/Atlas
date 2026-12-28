import { Button, Choices, colors, copyText, Field, Form, insert, look, openCommand, program, say, selection, setChrome, TextField, toast, Toggle, tool, working } from "atlas-sdk";
import { effect, Scroll, signal, Text, View } from "nsh";
import { LANGUAGES } from "../shared/languages";
import { saved } from "../shared/saved";

type Engine = "system" | "deepl" | "ai";
interface Made {
  from: string;
  to: string;
  text: string;
}
/** 密钥跟着设置存在这个工具自己的加密数据库里。 */
const FIRST = { mine: "", other: "", engines: ["system"] as Engine[], deepl: "", base: "", key: "", model: "" };
const options = saved("options", FIRST);
const now = () => {
  const o = { ...FIRST, ...options() };
  return { ...o, mine: o.mine || (look().chinese ? "zh-Hans" : "en"), other: o.other || (look().chinese ? "en" : "zh-Hans") };
};
const nameOf = (engine: Engine) => ({ system: say("系统翻译", "macOS"), deepl: "DeepL", ai: now().model || "AI" })[engine];
const languageOf = (id: string) => (LANGUAGES.find((l) => l.value === id) ?? LANGUAGES.find((l) => l.value.split("-")[0] === id.split("-")[0]))?.title ?? id;
function go(engine: Engine, text: string, to: string): Promise<Made> {
  const o = now();
  return program.json<Made>("translate", ["go"], { input: JSON.stringify({ engine, text, to, mine: o.mine, other: o.other, base: o.base, model: o.model, key: engine === "deepl" ? o.deepl : o.key }), seconds: 300 });
}
async function put(text: string): Promise<void> {
  if ((await insert({ text, restore: true })).copied) toast(say("已复制，按 ⌘V 粘贴", "Copied. Press ⌘V to paste"));
}
function Translate(props: { text?: string }) {
  const text = signal(props.text ?? "");
  const to = signal("");
  const made = signal<Partial<Record<Engine, Made | { failed: string }>>>({});
  let round = 0;
  effect(() => {
    const [typed, target, engines] = [text().trim(), to(), now().engines];
    const mine = ++round;
    if (!typed) return made.set({});
    // 打字停一下再翻
    setTimeout(() => {
      if (mine !== round) return;
      made.set({});
      for (const engine of engines) {
        go(engine, typed, target).then(
          (done) => mine === round && made.update((all) => ({ ...all, [engine]: done })),
          (error: Error) => mine === round && made.update((all) => ({ ...all, [engine]: { failed: error.message } })),
        );
      }
    }, 450);
  });
  const best = () => now().engines.map((e) => made()[e]).find((m): m is Made => !!m && "text" in m);
  effect(() => {
    const first = best();
    setChrome({
      search: false, title: first ? say(`翻成${languageOf(first.to)}`, `To ${languageOf(first.to)}`) : say("翻译", "Translate"),
      actions: [
        ...(first ? [{ title: say("复制译文", "Copy translation"), shortcut: "mod+enter", run: () => copyText(first.text) }, { title: say("替换选中的内容", "Replace the selection"), shortcut: "mod+shift+enter", run: () => put(first.text) }] : []),
        { title: say("翻译设置", "Translation settings"), run: () => openCommand("setup") },
      ],
    });
  });
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 16 }}>
        <TextField testID="text" label={best()?.from ? say(`原文，${languageOf(best()!.from)}`, `Original, ${languageOf(best()!.from)}`) : say("原文", "Original")} value={text()} onChange={(v) => text.set(v)} lines={5} autoFocus />
        <Field label={say("翻成", "Translate to")}>
          <Choices label={say("翻成", "Translate to")} value={to()} options={[{ value: "", title: say(`自动，${languageOf(now().mine)}和${languageOf(now().other)}互译`, `Auto, ${languageOf(now().mine)} ↔ ${languageOf(now().other)}`) }, ...LANGUAGES]} onChange={(v) => to.set(v)} />
        </Field>
        <If when={text().trim()}>
          <Each of={now().engines} key={(e) => e}>
            {(engine) => (
              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 12, color: colors().sub }}>{nameOf(engine())}</Text>
                <Text style={{ fontSize: 15, lineHeight: 23, color: colors().text }}>{!made()[engine()] ? say("正在翻", "Translating") : "failed" in made()[engine()]! ? (made()[engine()] as { failed: string }).failed : (made()[engine()] as Made).text}</Text>
              </View>
            )}
          </Each>
        </If>
      </View>
    </Scroll>
  );
}
function Setup() {
  setChrome({ search: false, title: say("翻译设置", "Translation settings") });
  const change = (next: Partial<typeof FIRST>) => void options.set({ ...FIRST, ...options(), ...next });
  const use = (engine: Engine) => (on: boolean) => change({ engines: (["system", "deepl", "ai"] as Engine[]).filter((e) => (e === engine ? on : now().engines.includes(e))) });
  return (
    <Form>
      <Field label={say("平时翻成", "Usually translate to")}><Choices label={say("平时翻成", "Usually translate to")} value={now().mine} options={LANGUAGES} onChange={(mine) => change({ mine })} /></Field>
      <Field label={say("原文就是它时，翻成", "If it’s already that, translate to")}><Choices label={say("原文就是它时，翻成", "If it’s already that, translate to")} value={now().other} options={LANGUAGES} onChange={(other) => change({ other })} /></Field>
      <Toggle label={say("系统翻译，不联网", "macOS translation, offline")} value={now().engines.includes("system")} onChange={use("system")} />
      <Toggle label="DeepL" note={say("文字会发给 DeepL", "Your text is sent to DeepL")} value={now().engines.includes("deepl")} onChange={use("deepl")} />
      <If when={now().engines.includes("deepl")}><TextField testID="deepl" label={say("DeepL 密钥", "DeepL key")} value={now().deepl} secret onChange={(deepl) => change({ deepl })} /></If>
      <Toggle label={say("自己的 AI 接口", "Your own AI service")} note={say("OpenAI 格式的都行，也可以是本机的 Ollama。文字会发到你填的地址", "Anything that speaks the OpenAI format, including Ollama on this Mac. Your text is sent to the address you enter")} value={now().engines.includes("ai")} onChange={use("ai")} />
      <If when={now().engines.includes("ai")}>
        <View style={{ gap: 16 }}>
          <TextField testID="base" label={say("接口地址", "Address")} value={now().base} onChange={(base) => change({ base })} placeholder="http://localhost:11434/v1" />
          <TextField testID="model" label={say("模型", "Model")} value={now().model} onChange={(model) => change({ model })} />
          <TextField testID="key" label={say("密钥", "Key")} value={now().key} secret onChange={(key) => change({ key })} />
        </View>
      </If>
      <View style={{ flexDirection: "row" }}><Button title={say("去翻译", "Translate something")} onPress={() => void openCommand("translate")} /></View>
    </Form>
  );
}
tool({
  translate: { view: (input) => <Translate text={input.text} /> },
  replace: {
    async run(input) {
      const text = input.text ?? (await selection.read()).text ?? "";
      if (!text.trim()) return toast(say("没有选中文字", "No text is selected"), true);
      await options.ready;
      const engine = now().engines[0] ?? "system";
      const done = await working(say("正在翻译", "Translating"), go(engine, text, ""));
      await put(done.text);
    },
  },
  setup: { view: () => <Setup /> },
});
