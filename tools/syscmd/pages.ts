// 系统设置有哪些页、哪些小项，和怎么找。面板和窗口里用同一份。
import { program } from "atlas-sdk";
import { signal } from "nsh";

export interface Page {
  id: string;
  name: string;
  en: string;
  icon: string;
  items: { anchor: string; title: string; words: string }[];
}
export interface Row {
  key: string;
  page: Page;
  anchor: string;
  title: string;
  words: string;
}
const all = signal<Page[] | null>(null);
/** 没读完是 `null`。 */
export const pages = () => all();
export const load = async () => void (all() ?? all.set(await program.json<Page[]>("syspages", ["pages"], { seconds: 20 })));
export const openPage = (row: Row) => program.json("syspages", ["open", row.page.id, row.anchor]);

/** 没打字时只有大页；打了字，小项也找，开头对上的排前面。 */
export function find(given: Page[], text: string): Row[] {
  const rows = given.flatMap((page): Row[] => [
    { key: page.id, page, anchor: "", title: page.name, words: page.en },
    ...page.items.map((item, i) => ({ key: `${page.id} ${item.anchor} ${i}`, page, anchor: item.anchor, title: item.title, words: `${item.words} ${page.name} ${page.en}` })),
  ]);
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows.filter((row) => !row.anchor);
  const score = (row: Row) => {
    const title = row.title.toLowerCase();
    if (!words.every((word) => title.includes(word) || row.words.toLowerCase().includes(word))) return 0;
    return (title.startsWith(words[0]!) ? 4 : words.every((word) => title.includes(word)) ? 3 : 1) + (row.anchor ? 0 : 0.5);
  };
  return rows.map((row) => ({ row, n: score(row) })).filter((hit) => hit.n).sort((a, b) => b.n - a.n).slice(0, 100).map((hit) => hit.row);
}
