import { List, program, say, searchText, tool } from "atlas-sdk";
import { computed, Image, signal } from "nsh";

interface Page {
  id: string;
  name: string;
  en: string;
  icon: string;
  items: { anchor: string; title: string; words: string }[];
}
interface Row {
  key: string;
  page: Page;
  anchor: string;
  title: string;
  words: string;
}
const pages = signal<Page[] | null>(null);
const load = async () => void (pages() ?? pages.set(await program.json<Page[]>("syspages", ["pages"], { seconds: 20 })));

function Pages() {
  void load();
  const rows = computed<Row[]>(() =>
    (pages() ?? []).flatMap((page) => [
      { key: page.id, page, anchor: "", title: page.name, words: page.en },
      ...page.items.map((item, i) => ({ key: `${page.id} ${item.anchor} ${i}`, page, anchor: item.anchor, title: item.title, words: `${item.words} ${page.name} ${page.en}` })),
    ]),
  );
  const shown = computed(() => {
    const words = searchText().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return rows().filter((row) => !row.anchor);
    const score = (row: Row) => {
      const title = row.title.toLowerCase();
      if (!words.every((word) => title.includes(word) || row.words.toLowerCase().includes(word))) return 0;
      return (title.startsWith(words[0]!) ? 4 : words.every((word) => title.includes(word)) ? 3 : 1) + (row.anchor ? 0 : 0.5);
    };
    return rows().map((row) => ({ row, n: score(row) })).filter((hit) => hit.n).sort((a, b) => b.n - a.n).slice(0, 100).map((hit) => hit.row);
  });
  return (
    <List
      items={shown()}
      loading={pages() === null}
      id={(row) => row.key}
      title={(row) => row.title}
      detail={(row) => (row.anchor ? row.page.name : "")}
      icon={(row) => <Image src={row.page.icon} style={{ width: 24, height: 24 }} />}
      selectFirst={searchText().trim() !== ""}
      placeholder={say("找一项设置：录屏、键盘、登录项", "Find a setting: screen recording, keyboard")}
      empty={pages() === null ? "" : say("系统设置里没有这一项", "Nothing in System Settings matches")}
      actions={(row) => [{ title: say("打开", "Open"), run: () => program.json("syspages", ["open", row.page.id, row.anchor]) }]}
    />
  );
}
tool({ open: { view: () => <Pages /> } });
