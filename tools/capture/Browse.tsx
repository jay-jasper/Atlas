// 在搜索面板里找截图。
import { closePanel, colors, Grid, say, searchText, toast } from "atlas-sdk";
import { Image, resource, signal, Text, View } from "nsh";
import { type Goal, hand, open } from "../shared/hand";
import { beautify, edit, pin, readText, redact } from "./flow";
import { ask, load, picture, putBack, shots, stars, texts, toggleStar, trash, trashed } from "./shots";
import { matching, nameOf, type Shot } from "./wall";

const day = (at: number) => {
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  return days <= 0 ? say("今天", "Today") : days === 1 ? say("昨天", "Yesterday") : days < 7 ? say("最近一周", "Past week") : new Date(at).toLocaleDateString([], { year: "numeric", month: "long" });
};

/** 一格里的小图。看到了才去拿。 */
function Small(props: { path: string }) {
  const src = resource(() => picture(props.path));
  return <If when={src()} else={<View style={{ width: 140, height: 94 }} />}>{(data) => <Image src={data()} style={{ width: 140, height: 94, objectFit: "contain" }} />}</If>;
}
export function Browse() {
  void load().catch((error: Error) => { toast(error.message, true); shots.set([]); });
  const goals = signal<Goal[]>([]);
  open().then((have) => goals.set(have), (error: unknown) => console.warn(String(error)));
  const find = () => {
    const starred = (s: Shot) => Number(stars().includes(s.path));
    const all = shots() ?? [];
    return searchText().trim() ? matching(all, texts(), searchText()) : [...all].sort((a, b) => starred(b) - starred(a) || b.at - a.at);
  };
  const other = (goal: Goal, title: string, s: Shot) => (goals().includes(goal) ? [{ title, run: () => (closePanel(), hand(goal, [s.path])) }] : []);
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
      placeholder={say("搜索图片中的文字", "Search text in images")}
      status={trashed().length ? say("已移到废纸篓。按 ⌘Z 放回原处", "Moved to the Trash. Press ⌘Z to put it back") : say(`${shots()?.length ?? 0} 张`, `${shots()?.length ?? 0} ${shots()?.length === 1 ? "item" : "items"}`)}
      empty={searchText() ? say("没有图片包含这些文字", "No images contain that text") : say("还没有截图。新截图会显示在这里", "No captures yet. New ones appear here")}
      render={(s) => (
        <View style={{ flex: 1, padding: 6, gap: 4, alignItems: "center" }}>
          <Each of={[s.path]}>{(path) => <Small path={path()} />}</Each>
          <Text style={{ fontSize: 11, numberOfLines: 1, color: colors().sub }}>{`${s.video ? say("录像 ", "Video ") : ""}${new Date(s.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}</Text>
        </View>
      )}
      actions={(s) => [
        { title: say("复制", "Copy"), run: async () => { await ask("copy", s.path); toast(say("已复制", "Copied")); closePanel(); } },
        { title: say("打开", "Open"), shortcut: "mod+o", run: () => ask("open", s.path) },
        ...(s.video ? [] : [
          { title: say("标注", "Annotate"), run: () => edit(s.path) },
          { title: say("贴在屏幕上", "Pin to screen"), run: () => (closePanel(), pin(s.path)) },
          { title: say("识别文字", "Read text"), run: () => readText([s.path]) },
          { title: say("自动打码", "Redact"), run: () => redact(s.path) },
          { title: say("美化", "Beautify"), run: () => (closePanel(), beautify(s.path)) },
          ...other("l", say("翻译", "Translate"), s),
        ]),
        ...other("q", say("询问 AI", "Ask AI"), s),
        ...other("u", say("上传", "Upload"), s),
        { title: stars().includes(s.path) ? say("取消收藏", "Unstar") : say("收藏（不会自动清理）", "Star (never cleaned up)"), shortcut: "mod+d", run: () => toggleStar([s.path]) },
        { title: say("在访达中显示", "Show in Finder"), shortcut: "mod+shift+f", run: () => ask("reveal", s.path) },
        { title: say("移到废纸篓", "Move to Trash"), shortcut: "mod+backspace", run: () => trash([s.path]) },
      ]}
      always={[...(trashed().length ? [{ title: say("放回原处", "Put back"), shortcut: "mod+z", run: putBack }] : []), { title: say("打开截图文件夹", "Open captures folder"), run: () => ask("reveal") }]}
    />
  );
}
