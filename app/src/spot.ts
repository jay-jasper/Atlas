// 认出打的是什么：网址、颜色、电脑上的位置。只看字，不碰电脑。
import { formats, parseColor } from "../../tools/shared/color";

/** 常见的结尾。不全，免得把 `readme.md`、`main.rs` 这种文件名当成网址。 */
const ENDS = "com cn net org io dev app ai co me tv cc gov edu info xyz top site online tech cloud so gg uk jp kr hk tw de fr eu us ca au sg in ru br ch nl se no fi es it pl".split(" ");

/** 是网址就给出能打开的那种写法。 */
export function linkOf(text: string): string | null {
  const plain = text.trim();
  if (!plain || /\s/.test(plain)) return null;
  if (/^https?:\/\/[^/?#]+/i.test(plain)) return plain;
  const [, host, port] = /^([a-z0-9-]+(?:\.[a-z0-9-]+)*)(:\d{2,5})?(?:[/?#].*)?$/i.exec(plain) ?? [];
  if (!host) return null;
  // 本机和局域网里的多半没有证书
  if (host === "localhost" || (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) && host.split(".").every((n) => Number(n) < 256) && (port || plain.includes("/")))) return `http://${plain}`;
  const parts = host.toLowerCase().split(".");
  return parts.length > 1 && parts.every((part) => part && !part.startsWith("-") && !part.endsWith("-")) && ENDS.includes(parts.at(-1)!) ? `https://${plain}` : null;
}

/** 是颜色就给出它和各种写法。光一个词、光几个数字都不算，那多半是在搜东西。 */
export function colorOf(text: string): { hex: string; all: { name: string; text: string }[] } | null {
  const plain = text.trim();
  if (!/^(#|[a-z]+\()/i.test(plain)) return null;
  const color = parseColor(plain);
  if (!color) return null;
  const all = formats(color);
  return { hex: all[0]!.text, all };
}

/** 是电脑上的位置：从 `/`、`~` 开头，Windows 上是 `C:\`。 */
export const isPath = (text: string) => /^(\/(?!\/)|~(\/|$)|[a-z]:[\\/])/i.test(text);

export const ENGINES = {
  google: { name: "Google", url: "https://www.google.com/search?q={query}" },
  bing: { name: "Bing", url: "https://www.bing.com/search?q={query}" },
  baidu: { name: "百度", url: "https://www.baidu.com/s?wd={query}" },
  duckduckgo: { name: "DuckDuckGo", url: "https://duckduckgo.com/?q={query}" },
} as const;
/** 用户自己填的要有 `{query}`，而且是网页。 */
export const isEngine = (url: string) => /^https?:\/\/[^/\s]+\/?\S*$/i.test(url) && url.includes("{query}");
export const searchUrl = (url: string, text: string) => url.replaceAll("{query}", () => encodeURIComponent(text));
