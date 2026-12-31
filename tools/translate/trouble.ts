// 没翻成。`why` 告诉界面放哪个按钮，不用去认文字。
import { type AiError, AtlasError, say } from "atlas-sdk";

export class Trouble extends Error {
  constructor(readonly why: string, text: string, readonly ai?: AiError) {
    super(text);
  }
}
/** Atlas 说的代号，写成这里的。 */
export function troubleOf(error: unknown): Trouble {
  if (error instanceof Trouble) return error;
  const { message } = error as Error;
  if (!(error instanceof AtlasError)) return new Trouble("other", message);
  switch (error.detail) {
    case "stopped": return new Trouble("stopped", "");
    case "translate.unknown": return new Trouble("unknown", say("认不出这是什么语言，点一下原文的语言告诉它", "Can’t tell which language this is. Click the original’s language to choose it"));
    case "translate.same": return new Trouble("same", say("原文已经是这种语言了，换一种来翻", "It’s already in that language. Pick another one"));
    case "translate.pair": return new Trouble("never", say("系统翻译不会翻这两种语言，换一个引擎试试", "macOS can’t translate between these languages. Try another engine"));
    case "translate.old": return new Trouble("old", say("系统自带的翻译要 macOS 15 以上，换一个引擎试试", "The built-in translator needs macOS 15 or later. Try another engine"));
    case "translate.download": return new Trouble("download", say("第一次翻这两种语言，要先下载语言包，下好以后不联网也能翻", "These languages need a one-time download. After that it works offline"));
    case "translate.canceled": return new Trouble("download", say("语言包没有下载", "The languages weren’t downloaded"));
    case "secret": return new Trouble("key", say("还没填 DeepL 的密钥", "Add your DeepL key first"));
    case "connect": case "timeout": case "cut": return new Trouble("network", message);
    default: return new Trouble("other", message);
  }
}
