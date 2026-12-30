import { clipboard, closePanel, openCommand, openWindow, program, results, say, selection, toast, tool, working } from "atlas-sdk";
import { lookUp } from "./dict";
import { aim, askAi, asked, languageOf, now, options, put, translate, used } from "./engine";
import { gist } from "./entry";
import { keepBar } from "./bar";
import { Prefs } from "./Prefs";
import { Quick, Word } from "./Quick";
import { TranslateDesk } from "./TranslateDesk";

/** 从快捷键来的没有字，先去读选中的；没选、不让读，就打开空的。 */
const given = async (text?: string) => ({ text: text ?? (await selection.read().catch(() => ({ text: "" }))).text });

/** `translate` 是要这边去问 AI；`copy`、`copied` 是用户在译文上点了复制。 */
interface Said {
  translate?: string[];
  to?: string;
  copy?: string;
  copied?: boolean;
}
/** 框一块，或者翻一张图。用排第一的那家引擎，和翻文字的设置是同一份。 */
async function shot(file = "", at = ""): Promise<void> {
  await options.ready;
  closePanel();
  let last: Said | null = null;
  const err = await new Promise<string>((resolve, reject) => {
    const running = program.start<Said | null>("shot", [], {
      first: () => ({ ...asked(now().engines[0] ?? "system"), file, at }),
      message(said) {
        last = said;
        if (said?.translate) void pieces(said.translate, said.to!).then((made) => ({ made }), (error: Error) => { toast(error.message, true); return {}; }).then(async (back) => (await running).send(back));
      },
      end: (ended) => resolve(ended.code === 0 ? "" : ended.err.trim()),
    });
    running.catch(reject);
  });
  if (err) return toast(err, true);
  last = last as Said | null;
  if (last?.copy) await clipboard.write({ text: last.copy });
  if (last?.copy || last?.copied) toast(say("已复制", "Copied"));
}
/** 一段一段问 AI，最多同时两段，多的在 Atlas 那边也是排队。 */
async function pieces(texts: string[], to: string): Promise<string[]> {
  const made: string[] = [];
  let next = 0;
  const line = async () => {
    for (let n = next++; n < texts.length; n = next++) made[n] = await askAi(texts[n]!, to);
  };
  await Promise.all([line(), line()]);
  return made;
}

// 在 Atlas 里打一个词，结果里直接有释义
results(async (text) => {
  const entry = await lookUp(text);
  return entry ? [{ title: gist(entry), note: entry.sound || say("词典", "Dictionary"), run: () => openCommand("word", { text }) }] : [];
});
tool({
  translate: { run: async (input) => openCommand("text", await given(input.text)) },
  text: { view: (input) => <Quick text={input.text} /> },
  shot: { run: () => shot() },
  "shot-file": { run: async (input) => shot(input.files?.[0] ?? (await selection.read().catch(() => null))?.files?.[0], input.text) },
  look: { run: async (input) => openCommand("word", await given(input.text)) },
  word: { view: (input) => <Word text={input.text} /> },
  desk: {
    window: { title: () => say("翻译台", "Translation desk"), width: 1140, height: 700, minWidth: 860, minHeight: 480, view: () => <TranslateDesk picture={shot} /> },
  },
  // 清单里没有它：只从翻译台、小窗和 Atlas 的“设置”打开
  prefs: { window: { title: () => say("翻译设置", "Translation settings"), width: 620, height: 700, minWidth: 520, minHeight: 440, view: () => <Prefs /> } },
  replace: {
    async run(input) {
      const text = input.text ?? (await selection.read()).text ?? "";
      if (!text.trim()) return toast(say("没有选中文字", "No text is selected"), true);
      await options.ready;
      // 翻完一次放进去，不一个字一个字往别人的框里写；没下语言包的，用户按了这条就是要翻，直接去下
      const job = translate(now().engines[0] ?? "system", text, "", { download: true });
      const done = await working(say("正在翻译，翻好就换掉", "Translating, then replacing"), job.done, job.stop).catch((error: Error) => { if (error.message) throw error; });
      if (!done) return;
      used(done);
      if (await put(done.text)) toast(say(`换成了${languageOf(done.to)}`, `Replaced with ${languageOf(done.to)}`));
    },
  },
  // 菜单栏的“平时翻成”
  into: { run: async (input) => { await options.ready; if (input.text) await aim(input.text); } },
  setup: { run: () => openWindow("prefs") },
}, keepBar, undefined, () => openWindow("prefs"));
