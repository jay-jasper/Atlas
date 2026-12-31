// 按名字、拼音、首字母找菜单里的一条，几个工具共用。

/** 每个词都要出现，标题开头对上的排前面。原文对不上的再看拼音和首字母，排在后面。 */
export function find<T extends { titles: string[]; find?: string[] }>(items: T[], text: string): T[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  const score = (item: T) => {
    const [title, all] = [item.titles.at(-1)!.toLowerCase(), item.titles.join(" ").toLowerCase()];
    if (words.every((w) => all.includes(w))) return title.startsWith(words[0]!) ? 6 : words.every((w) => title.includes(w)) ? 5 : 4;
    const said = item.find?.map((one) => one.split("\n")) ?? [];
    if (!words.every((w) => said.some((ways) => ways.some((way) => way.includes(w))))) return 0;
    const last = said.at(-1)!;
    return last.some((way) => way.startsWith(words[0]!)) ? 3 : words.every((w) => last.some((way) => way.includes(w))) ? 2 : 1;
  };
  return items.map((item) => ({ item, s: score(item) })).filter((x) => x.s).sort((a, b) => b.s - a.s).map((x) => x.item);
}
