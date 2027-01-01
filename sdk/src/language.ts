// 语言：系统自带的离线翻译和词典、认是哪种语言。都不联网，不用权限。词典只有 Mac 有；Windows 上的翻译只有中文和英文互译。
import { call } from "./host";
import { type Job, job, type JobOptions } from "./job";
import type { Spoken } from "./speech";

export interface TranslateOptions extends JobOptions {
  /** 原文是什么语言，先用 `detect` 认。 */
  from?: string;
  to: string;
  /** 用户点了下载：语言包没下时 Mac 上系统会弹窗问，Windows 上直接下，`onProgress` 是下到哪了（只有 Windows）。不写就不下，抛 `failed`、`detail` 是 `translate.download`。只有用户刚用过这个工具才行。 */
  download?: boolean;
  /** 翻好一段给一段。 */
  onPart?: (n: number, text: string) => void;
}
export const language = {
  /**
   * 翻译，和 `texts` 一一对应，没有字的几段照原样。Mac 上要 macOS 15。`stop()` 停下，已经给的还在。
   * 没成的 `detail`：`translate.unknown` 不知道原文是哪种，`translate.same` 两边一样，`translate.pair` 系统不会翻，`translate.download` 要先下载。
   */
  translate: (texts: string[], { onPart, onProgress, ...options }: TranslateOptions): Job<string[]> =>
    job<string[]>("language.translate", { texts, ...options }, { onProgress, onSay: (said) => { const { n, text } = said as { n: number; text: string }; onPart?.(n, text); } }),
  /** 是哪种语言，例如 `zh-Hans`、`en`；认不出是 `null`。 */
  detect: (text: string) => (text.trim() ? job<string | null>("language.detect", { text }) : Promise.resolve(null)),
  /** 切成一句一句，给 `speech.say`。PDF 里断开的行接上，网址念成“链接”，中文里夹着的整句英文用英文的声音。 */
  sentences: (text: string) => (text.trim() ? job<Spoken[]>("language.sentences", { text }) : Promise.resolve([])),
  /** 系统词典里的释义，一整段没有换行；没有这个词是 `null`。 */
  define: (word: string) => (word.trim() ? job<string | null>("language.define", { word }) : Promise.resolve(null)),
  /** 在“词典”里打开这个词。只有用户刚用过这个工具才行。 */
  look: (word: string) => call<boolean>("language.look", { word }),
};
