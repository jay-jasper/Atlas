import { browser, colors, copyText, type Job, List, say, searchText, system, tool, type WebPages, why } from "atlas-sdk";
import { cleanup, effect, Image, signal, Text } from "nsh";

type Kind = "bookmarks" | "history";
/** `chrome://` 这类只有原来的浏览器认得。 */
const isWeb = (url: string) => /^https?:\/\//i.test(url);

function Pages(props: { kind: Kind }) {
  const found = signal<WebPages | null>(null);
  const problem = signal("");
  const icons = signal<Record<string, string>>({});
  let going: Job<WebPages> | undefined;
  let pictured = false;
  // 打一个字搜一次，前一次没搜完的不要了。结果到以前留着旧的，不闪
  effect(() => {
    going?.stop();
    const mine = browser[props.kind](searchText(), { icons: !pictured });
    going = mine;
    mine.then((all) => {
      if (all.icons) {
        pictured = true;
        icons.set(all.icons);
      }
      if (going !== mine) return;
      going = undefined;
      problem.set("");
      found.set(all);
    }, (error: Error) => {
      if (going !== mine) return;
      going = undefined;
      problem.set(error.message);
      found.set({ pages: [], total: 0, failed: [] });
    });
  });
  cleanup(() => going?.stop());
  const when = (at: number) => new Date(at).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const failed = () => found()?.failed ?? [];
  const locked = () => failed().some((one) => one.why === "system:disk");
  return (
    <List
      items={found()?.pages ?? []}
      loading={found() === null}
      id={(page) => page.url}
      title={(page) => page.title || page.url}
      detail={(page) => (page.at ? when(page.at) : page.folder || page.site)}
      icon={(page) => <If when={icons()[page.browser]}>{(src) => <Image src={src()} style={{ width: 22, height: 22 }} />}</If>}
      selectFirst={searchText().trim() !== ""}
      header={
        <If when={failed().length}>
          <Text style={{ paddingHorizontal: 24, paddingVertical: 8, fontSize: 12, lineHeight: 17, color: colors().sub }}>
            {locked()
              ? say("未包含 Safari。请在系统设置的“完全磁盘访问权限”中允许 Atlas，按 ⌘K 可直接打开。", "Safari isn’t included. Allow Atlas under Full Disk Access in System Settings. Press ⌘K to open it.")
              : say(`无法读取：${failed().map((one) => `${one.browser}（${why(one.why)}）`).join("、")}`, `Couldn’t read: ${failed().map((one) => `${one.browser} (${why(one.why)})`).join(", ")}`)}
          </Text>
        </If>
      }
      placeholder={props.kind === "history" ? say("搜索浏览历史", "Search browsing history") : say("按名称、网址或拼音搜索书签", "Search bookmarks")}
      status={found() && !problem() ? say(`${found()!.total} 条`, `${found()!.total} ${found()!.total === 1 ? "page" : "pages"}`) : ""}
      empty={found() === null ? "" : problem() || say("未找到结果", "Nothing found")}
      text={(page) => page.url}
      actions={(page) => [
        { title: say("打开", "Open"), run: () => browser.open(page.url, isWeb(page.url) ? undefined : page.browser) },
        { title: say(`用 ${page.browser} 打开`, `Open in ${page.browser}`), shortcut: "mod+enter", run: () => browser.open(page.url, page.browser) },
        { title: say("复制网址", "Copy link"), shortcut: "shift+enter", run: () => copyText(page.url) },
      ]}
      always={locked() ? [{ title: say("打开“完全磁盘访问权限”", "Open Full Disk Access"), run: () => system.guide("disk") }] : []}
    />
  );
}
tool({ find: { view: () => <Pages kind="bookmarks" /> }, history: { view: () => <Pages kind="history" /> } });
