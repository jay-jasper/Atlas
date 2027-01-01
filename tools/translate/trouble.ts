// 没翻成。`why` 告诉界面放哪个按钮，不用去认文字。
import { type AiError, AtlasError, say } from "atlas-sdk";
import { fetchFailed, needs, translator, WINDOWS } from "../shared/models";

export class Trouble extends Error {
  constructor(readonly why: string, text: string, readonly ai?: AiError) {
    super(text);
  }
}
/** Atlas 说的代号，写成这里的。`to` 是要翻成什么，Windows 上两个方向要下的不一样大。 */
export function troubleOf(error: unknown, to = ""): Trouble {
  if (error instanceof Trouble) return error;
  const { message } = error as Error;
  if (!(error instanceof AtlasError)) return new Trouble("other", message);
  if (WINDOWS) {
    if (error.detail === "translate.download") return new Trouble("download", needs(translator(to)));
    if (error.detail === "translate.pair") return new Trouble("never", say("离线翻译目前只支持中文和英文互译，请更换引擎", "Offline translation only supports Chinese and English for now. Try another engine"));
    const failed = fetchFailed(error);
    if (failed) return new Trouble("network", failed);
  }
  switch (error.detail) {
    case "stopped": return new Trouble("stopped", "");
    case "translate.unknown": return new Trouble("unknown", say("无法识别语言，请点击原文语言进行选择", "Couldn’t detect the language. Click the original’s language to choose it"));
    case "translate.same": return new Trouble("same", say("原文已是该语言，请选择其他语言", "It’s already in that language. Choose another one"));
    case "translate.pair": return new Trouble("never", say("系统翻译不支持这两种语言互译，请更换引擎", "macOS can’t translate between these languages. Try another engine"));
    case "translate.old": return new Trouble("old", say("系统翻译需要 macOS 15 或更高版本，请更换引擎", "The built-in translator needs macOS 15 or later. Try another engine"));
    case "translate.download": return new Trouble("download", say("首次翻译这两种语言需要下载语言包，下载后可离线使用", "These languages need a one-time download. After that it works offline"));
    case "translate.canceled": return new Trouble("download", say("语言包未下载", "The languages weren’t downloaded"));
    case "secret": return new Trouble("key", say("尚未输入 DeepL 密钥", "Add your DeepL key first"));
    case "connect": case "timeout": case "cut": return new Trouble("network", message);
    default: return new Trouble("other", message);
  }
}
