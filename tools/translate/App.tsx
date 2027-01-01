import { menuBar, openCommand, openWindow, results, say, selection, toast, tool, working } from "atlas-sdk";
import { lookUp } from "./dict";
import { asking, stoppable, translator, WINDOWS } from "../shared/models";
import { aim, directions, languageOf, type Made, now, offered, options, put, translate, used } from "./engine";
import { gist } from "./entry";
import { keepBar } from "./bar";
import { Prefs } from "./Prefs";
import { Quick, Word } from "./Quick";
import { shot } from "./shot";
import { TranslateDesk } from "./TranslateDesk";

/** 从快捷键来的没有字，先去读选中的；没选、不让读，就打开空的。 */
const given = async (text?: string) => ({ text: text ?? (await selection.read().catch(() => ({ text: "" }))).text });

// 在 Atlas 里打一个词，结果里直接有释义
results(async (text) => {
  const entry = await lookUp(text);
  return entry ? [{ title: gist(entry), note: entry.sound || say("词典", "Dictionary"), run: () => openCommand("word", { text }) }] : [];
});
/** 认得出字的图片。 */
const PICTURE = /\.(png|jpe?g|heic|webp|gif|tiff?|bmp|avif)$/i;
menuBar.onDrop((files) => {
  const file = files.find((path) => PICTURE.test(path));
  if (!file) throw new Error(say("只能翻译图片中的文字，请拖入一张图片", "Drop an image to translate the text in it"));
  return shot(file);
});
menuBar.onMiddle(() => shot());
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
      // 翻完一次放进去，不一个字一个字往别人的框里写；没下语言包的，用户按了这条就是要翻，Mac 上直接去下，由系统问
      const [engine, doing] = [now().engines[0] ?? "system", say("正在翻译，完成后替换", "Translating. The selection is replaced when it’s done")];
      const begin = (download: boolean, onProgress?: (at: number) => void) => {
        let loading = false;
        return translate(engine, text, "", { download, hear: (one) => { if (one.loading !== undefined || loading) { loading = one.loading !== undefined; onProgress?.(one.loading ?? 1); } } });
      };
      let done: Made | void;
      if (WINDOWS) done = await asking(translator((await directions(text)).to), doing, (go) => { const job = begin(go !== undefined, go?.onProgress); return stoppable(job.done, job.stop); });
      else {
        const job = begin(true);
        done = await working(doing, job.done, job.stop).catch((error: Error) => { if (error.message) throw error; });
      }
      if (!done) return;
      used(done);
      if (await put(done.text)) toast(say(`已替换为${languageOf(done.to)}`, `Replaced with ${languageOf(done.to)}`));
    },
  },
  // 菜单栏的“平时翻成”
  into: { run: async (input) => {
    await options.ready;
    if (!input.text) return;
    // 清单里那份菜单两边共用，列着 Windows 上还不会的语言
    if (!offered(input.text)) return toast(say("离线翻译目前只支持中文和英文互译。翻译其他语言，请先在翻译设置中开启 DeepL 或 AI。", "Offline translation only supports Chinese and English for now. For other languages, turn on DeepL or AI in translation settings first."), true);
    await aim(input.text);
  } },
  setup: { run: () => openWindow("prefs") },
}, keepBar, undefined, () => openWindow("prefs"));
