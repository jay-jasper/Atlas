import { colors, copyText, db, List, program, say, searchText, tool } from "atlas-sdk";
import { computed, Image, signal, Text } from "nsh";
import { filter, type Page, unique } from "./pages";

interface Found {
  pages: [string, string, string, string][];
  failed: [string, string][];
  icons: Record<string, string>;
}
type Kind = "bookmarks" | "history";

function Pages(props: { kind: Kind }) {
  const all = signal<Page[] | null>(null);
  const failed = signal<[string, string][]>([]);
  const icons = signal<Record<string, string>>({});
  const load = async () => {
    const found = await program.json<Found>("bookmarks", [props.kind], { seconds: 60 });
    const pages = unique(found.pages, props.kind === "history");
    failed.set(found.failed);
    icons.set(found.icons);
    all.set(pages);
    const names = await db.query<{ value: string; p: string }>("SELECT value, pinyin(value) AS p FROM json_each(?)", [JSON.stringify(pages.map((p) => p.title).filter((t) => /\p{Script=Han}/u.test(t)))]);
    const known = new Map(names.map((row) => [row.value, row.p]));
    all.set(pages.map((page) => ({ ...page, pinyin: known.get(page.title) ?? "" })));
  };
  void load();
  const shown = computed(() => filter(all() ?? [], searchText()).slice(0, 300));
  const when = (at: number) => new Date(at).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const locked = () => failed().some(([, why]) => why === "permission");
  return (
    <List
      items={shown()}
      loading={all() === null}
      id={(page) => page.url}
      title={(page) => page.title || page.url}
      detail={(page) => (page.at ? when(page.at) : page.folder || page.site)}
      icon={(page) => <If when={icons()[page.browser]}>{(src) => <Image src={src()} style={{ width: 22, height: 22 }} />}</If>}
      selectFirst={searchText().trim() !== ""}
      header={
        <If when={failed().length}>
          <Text style={{ paddingHorizontal: 24, paddingVertical: 8, fontSize: 12, lineHeight: 17, color: colors().sub }}>
            {locked()
              ? say("没读 Safari 的：要在系统设置的“完全磁盘访问权限”里允许 Atlas。按 ⌘K 可以直接打开那一页", "Safari isn’t included. Allow Atlas under Full Disk Access in System Settings. Press ⌘K to open that page")
              : say(`没读到：${failed().map(([name, why]) => `${name}（${why}）`).join("、")}`, `Couldn’t read: ${failed().map(([name, why]) => `${name} (${why})`).join(", ")}`)}
          </Text>
        </If>
      }
      placeholder={props.kind === "history" ? say("找看过的网页", "Find a page you visited") : say("找书签：名字、网址、拼音", "Find a bookmark")}
      status={all() ? say(`${all()!.length} 条`, `${all()!.length} pages`) : ""}
      empty={all() === null ? "" : say("没有找到", "Nothing found")}
      text={(page) => page.url}
      actions={(page) => [
        { title: say("打开", "Open"), run: () => program.json("bookmarks", ["open", page.url]) },
        { title: say(`用 ${page.browser} 打开`, `Open in ${page.browser}`), shortcut: "mod+enter", run: () => program.json("bookmarks", ["open", page.url, page.browser]) },
        { title: say("复制网址", "Copy link"), shortcut: "shift+enter", run: () => copyText(page.url) },
      ]}
      always={locked() ? [{ title: say("打开“完全磁盘访问权限”", "Open Full Disk Access"), run: () => program.json("bookmarks", ["allow"]) }] : []}
    />
  );
}
tool({ find: { view: () => <Pages kind="bookmarks" /> }, history: { view: () => <Pages kind="history" /> } });
