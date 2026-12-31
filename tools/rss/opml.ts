// 别的阅读器导出的订阅清单。
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (text: string) => text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex?: string, number?: string, name?: string) => {
  const code = hex ? parseInt(hex, 16) : Number(number);
  return name ? NAMED[name] ?? all : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
});
/** 不是 OPML 就是 `null`。 */
export function feedsIn(text: string): { url: string; title: string }[] | null {
  const body = text.replace(/<!--[\s\S]*?-->/g, "");
  if (!/<opml[\s>]/i.test(body)) return null;
  return [...body.matchAll(/<outline\b((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)/g)].flatMap(([, all = ""]) => {
    const parts = Object.fromEntries([...all.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, name, a, b]) => [name!, plain(a ?? b ?? "")]));
    return parts.xmlUrl ? [{ url: parts.xmlUrl, title: parts.title || parts.text || "" }] : [];
  });
}
