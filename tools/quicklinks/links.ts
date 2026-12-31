// 带参数的链接。`{名字}` 是要用户填的，几个固定的名字由 Atlas 填。
export interface Link {
  id: string;
  name: string;
  /** 网址、文件夹、文件或应用的位置。 */
  target: string;
}
type Kind = "selection" | "clipboard" | "date" | "ask";
export interface Hole {
  /** 花括号里写的，原样。 */
  raw: string;
  kind: Kind;
  /** 要用户填的叫什么；日期是格式。 */
  name: string;
}
const FIXED: Record<string, Kind> = { selection: "selection", 选中内容: "selection", clipboard: "clipboard", 剪贴板: "clipboard", date: "date", 日期: "date" };

export function holesOf(target: string): Hole[] {
  const found = new Map<string, Hole>();
  for (const [raw, inside] of target.matchAll(/\{([^{}]{1,40})\}/g)) {
    const [word, ...rest] = inside!.trim().split(":");
    const kind = FIXED[word!.trim().toLowerCase()] ?? "ask";
    found.set(raw, { raw, kind, name: kind === "ask" ? inside!.trim() : rest.join(":") });
  }
  return [...found.values()];
}
export const isWeb = (target: string) => /^[a-z][a-z0-9+.-]*:/i.test(target) && !/^file:/i.test(target);
export function writeDate(at: Date, format: string): string {
  const parts: Record<string, string> = { yyyy: String(at.getFullYear()), MM: String(at.getMonth() + 1).padStart(2, "0"), dd: String(at.getDate()).padStart(2, "0"), HH: String(at.getHours()).padStart(2, "0"), mm: String(at.getMinutes()).padStart(2, "0") };
  return (format || "yyyy-MM-dd").replace(/yyyy|MM|dd|HH|mm/g, (part) => parts[part]!);
}
/** 把空填上。网址里的要编码；整个网址就是一个空时不编码，才能打开选中的网址。 */
export function fill(target: string, values: Record<string, string>): string {
  const whole = /^\{[^{}]+\}$/.test(target.trim());
  return target.replace(/\{[^{}]{1,40}\}/g, (raw) => {
    const value = values[raw] ?? "";
    return !whole && isWeb(target) ? encodeURIComponent(value) : value;
  });
}
/** 没写 `https://` 的网址补上；`~` 留给 Atlas 认。 */
export function tidyTarget(typed: string): string {
  const target = typed.trim();
  if (/^[~/{]/.test(target) || isWeb(target)) return target;
  return /^[\w-]+(\.[\w-]+)+([/:?#].*)?$/.test(target) ? `https://${target}` : target;
}
/** 怎么打开：应用另有办法，别的（网址、文件夹、文件）都一样。`file://` 换成位置。 */
export function placeOf(target: string): { place: string; app: boolean } {
  const place = /^file:\/\//i.test(target) ? decodeURIComponent(target.replace(/^file:\/\/(localhost)?/i, "")) : target;
  const app = !isWeb(place) && /\.(app|exe|lnk)\/?$/i.test(place);
  return { place: app ? place.replace(/\/$/, "") : place, app };
}
export const STARTERS: Omit<Link, "id">[] = [
  { name: "Google", target: "https://www.google.com/search?q={关键词}" },
  { name: "百度", target: "https://www.baidu.com/s?wd={关键词}" },
  { name: "Bing", target: "https://www.bing.com/search?q={关键词}" },
  { name: "GitHub", target: "https://github.com/search?q={关键词}" },
  { name: "维基百科", target: "https://zh.wikipedia.org/w/index.php?search={关键词}" },
  { name: "YouTube", target: "https://www.youtube.com/results?search_query={关键词}" },
  { name: "哔哩哔哩", target: "https://search.bilibili.com/all?keyword={关键词}" },
  { name: "高德地图", target: "https://www.amap.com/search?query={地点}" },
];
