import { Choices, colors, copyText, Field, openCommand, openWindow, say, selection, setChrome, TextField, toast, tool, working } from "atlas-sdk";
import { effect, Scroll, signal, Text, View } from "nsh";
import { LANGUAGES } from "../shared/languages";
import { following, go, languageOf, type Made, nameOf, now, options, put } from "./engine";
import { TranslateDesk } from "./TranslateDesk";

function Translate(props: { text?: string }) {
  const text = signal(props.text ?? "");
  const to = signal("");
  const { made, best } = following(text, to);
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
tool({
  // 从快捷键来的没有字，先去读选中的；没选、不让读，就打开空的
  translate: { run: async (input) => openCommand("text", { text: input.text ?? (await selection.read().catch(() => ({ text: "" }))).text }) },
  text: { view: (input) => <Translate text={input.text} /> },
  desk: {
    window: { title: () => say("翻译台", "Translation desk"), width: 1140, height: 700, minWidth: 860, minHeight: 480, view: (input) => <TranslateDesk settings={input.id === "settings"} /> },
  },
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
  setup: { run: () => openWindow("desk", { id: "settings" }) },
}, undefined, undefined, () => openWindow("desk", { id: "settings" }));
