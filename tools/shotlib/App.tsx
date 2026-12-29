import { closePanel, colors, Grid, say, searchText, setting, toast, tool, tools } from "atlas-sdk";
import { Image, resource, signal, Text, View } from "nsh";
import { Gallery } from "./Gallery";
import { ask, load, picture, putBack, shots, stars, texts, toggleStar, trash, trashed } from "./shots";
import { matching, nameOf, type Shot } from "./wall";

const day = (at: number) => {
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  return days <= 0 ? say("今天", "Today") : days === 1 ? say("昨天", "Yesterday") : days < 7 ? say("这一周", "This week") : new Date(at).toLocaleDateString([], { year: "numeric", month: "long" });
};

/** 一格里的小图。看到了才去拿。 */
function Small(props: { path: string }) {
  const src = resource(() => picture(props.path));
  return <If when={src()} else={<View style={{ width: 140, height: 94 }} />}>{(data) => <Image src={data()} style={{ width: 140, height: 94, objectFit: "contain" }} />}</If>;
}
function Library() {
  void load().catch((error: Error) => { toast(error.message, true); shots.set([]); });
  const can = signal<string[]>([]);
  void tools.can(["atlas.pin/file", "atlas.capture/edit", "atlas.beautify/make", "atlas.upload/send"]).then((have) => can.set(have));
  const find = () => {
    const starred = (s: Shot) => Number(stars().includes(s.path));
    const all = shots() ?? [];
    return searchText().trim() ? matching(all, texts(), searchText()) : [...all].sort((a, b) => starred(b) - starred(a) || b.at - a.at);
  };
  const hand = (id: string, title: string, s: Shot) => (can().includes(id) ? [{ title, run: async () => { closePanel(); await tools.open(id, { files: [s.path] }); } }] : []);
  return (
    <Grid<Shot>
      items={find()}
      loading={shots() === null}
      columns={4}
      cell={132}
      id={(s) => s.path}
      title={(s) => nameOf(s.path)}
      group={searchText() ? undefined : (s) => (stars().includes(s.path) ? say("收藏", "Starred") : day(s.at))}
      text={(s) => texts()[s.path] ?? ""}
      selectFirst={searchText() !== ""}
      placeholder={say("搜图上的文字", "Search text in images")}
      status={trashed().length ? say("已移到废纸篓，按 ⌘Z 放回来", "Moved to the Trash. Press ⌘Z to put it back") : say(`${shots()?.length ?? 0} 张`, `${shots()?.length ?? 0} items`)}
      empty={searchText() ? say("没有哪张图上有这些字", "No image has that text") : say("还没有截图。截了就会出现在这里", "No captures yet. They appear here as you take them")}
      render={(s) => (
        <View style={{ flex: 1, padding: 6, gap: 4, alignItems: "center" }}>
          <Each of={[s.path]}>{(path) => <Small path={path()} />}</Each>
          <Text style={{ fontSize: 11, numberOfLines: 1, color: colors().sub }}>{`${s.video ? say("录像 ", "Video ") : ""}${new Date(s.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}</Text>
        </View>
      )}
      actions={(s) => [
        { title: say("复制", "Copy"), run: async () => { await ask("copy", s.path); toast(say("已复制", "Copied")); closePanel(); } },
        { title: say("打开", "Open"), shortcut: "mod+o", run: () => ask("open", s.path) },
        ...(s.video ? [] : [...hand("atlas.capture/edit", say("标注", "Annotate"), s), ...hand("atlas.pin/file", say("贴在屏幕上", "Pin to screen"), s), ...hand("atlas.beautify/make", say("美化", "Beautify"), s)]),
        ...hand("atlas.upload/send", say("上传", "Upload"), s),
        { title: stars().includes(s.path) ? say("取消收藏", "Unstar") : say("收藏，不会被清掉", "Star, never clean up"), shortcut: "mod+d", run: () => toggleStar([s.path]) },
        { title: say("在访达里显示", "Show in Finder"), shortcut: "mod+shift+f", run: () => ask("reveal", s.path) },
        { title: say("移到废纸篓", "Move to Trash"), shortcut: "mod+backspace", run: () => trash([s.path]) },
      ]}
      always={[...(trashed().length ? [{ title: say("放回来", "Put back"), shortcut: "mod+z", run: putBack }] : []), { title: say("打开截图文件夹", "Open the captures folder"), run: () => ask("reveal") }]}
    />
  );
}
/** 每天清一次过期的。收藏没读出来就不清。 */
async function tidy(): Promise<void> {
  const days = setting<string>("days") ?? "30";
  if (days === "never") return;
  const keep = await stars.ready;
  await ask<number>("old", days, ...keep);
}
tool({
  browse: { view: () => <Library /> },
  gallery: { window: { title: () => say("截图墙", "Capture wall"), width: 1140, height: 740, minWidth: 780, view: () => <Gallery /> } },
}, () => {
  const go = () => void tidy().catch((error: unknown) => console.warn(String(error)));
  go();
  setInterval(go, 86_400_000);
});
