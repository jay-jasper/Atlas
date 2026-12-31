// 界面文字。文案按 Mac 写，别的系统在这里换叫法。
import { t as translate } from "nsh/i18n";
import { platform } from "nsh";
import { forWindows, words } from "../../sdk/src/words";

const plain = translate as (key: string, options?: object) => string;
/** 只换文案里的，填进去的内容原样：不然“只支持 macOS”会变成“只支持 Windows”，用户的文件名也会被改。 */
export function filled(options: object | undefined, say: (options: object | undefined) => string): string {
  const texts = Object.entries(options ?? {}).filter((one): one is [string, string] => typeof one[1] === "string");
  const kept = say({ ...options, ...Object.fromEntries(texts.map(([name], i) => [name, `\u0001${i}\u0001`])) });
  return forWindows(kept).replace(/\u0001(\d+)\u0001/g, (_, i: string) => texts[Number(i)]![1]);
}
export const t = ((key: string, options?: object) => (platform.os === "windows" ? filled(options, (own) => plain(key, own)) : plain(key, options))) as typeof translate;
export { words };
