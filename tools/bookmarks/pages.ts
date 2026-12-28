export interface Page {
  title: string;
  url: string;
  site: string;
  folder: string;
  /** 历史才有：最近一次看的时间。 */
  at: number;
  browser: string;
  pinyin: string;
}
const siteOf = (url: string) => /^[a-z]+:\/\/(?:[^/@]*@)?(?:www\.)?([^/:?#]+)/i.exec(url)?.[1] ?? "";
/** 同一个网址只留一条：书签留有名字的，历史留最近的。 */
export function unique(rows: [string, string, string, string][], history: boolean): Page[] {
  const kept = new Map<string, Page>();
  for (const [title, url, more, browser] of rows) {
    const page = { title, url, site: siteOf(url), folder: history ? "" : more, at: history ? Number(more) : 0, browser, pinyin: "" };
    const old = kept.get(url);
    if (!old || page.at > old.at || (!old.title && title)) kept.set(url, page);
  }
  return [...kept.values()].sort((a, b) => b.at - a.at);
}
/** 每个词都要对上；名字开头对上的靠前，其余保持原来的顺序。 */
export function filter(all: Page[], query: string): Page[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return all;
  const hits: { page: Page; n: number }[] = [];
  for (const page of all) {
    const title = page.title.toLowerCase();
    let n = 0;
    const every = words.every((word) => {
      const score = title.startsWith(word) ? 4 : title.includes(word) ? 3 : page.site.toLowerCase().includes(word) ? 2 : page.url.toLowerCase().includes(word) || page.folder.toLowerCase().includes(word) || page.pinyin.includes(word) ? 1 : 0;
      n += score;
      return score > 0;
    });
    if (every) hits.push({ page, n });
  }
  return hits.sort((a, b) => b.n - a.n).map((hit) => hit.page);
}
