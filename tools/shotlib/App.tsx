import { closePanel, colors, db, Grid, program, say, searchText, setting, toast, tool, tools } from "atlas-sdk";
import { Image, signal, Text, View } from "nsh";
import { saved } from "../shared/saved";

interface Shot {
  path: string;
  at: number;
  size: number;
  video: boolean;
  ours: boolean;
}
interface Seen {
  path: string;
  text: string;
  image: string;
}
const ask = <T,>(...args: string[]) => program.json<T>("shotlib", args, { seconds: 120 });
const stars = saved<string[]>("stars", []);
const shots = signal<Shot[] | null>(null);
/** 读过的：小图和字，存在数据库里，下次直接用。 */
const seen = signal<Record<string, Seen>>({});
const trashed = signal<string[]>([]);
const ready = db.run([{ sql: "CREATE TABLE IF NOT EXISTS shots (path TEXT PRIMARY KEY, at INTEGER, text TEXT, image TEXT)" }]);
let reading = false;

async function load(): Promise<void> {
  await ready;
  const list = (await ask<Shot[]>("list")).sort((a, b) => b.at - a.at);
  const old = await db.query<Seen & { at: number }>("SELECT path, at, text, image FROM shots");
  // 文件没了的，记录也删掉
  const now = new Map(list.map((s) => [s.path, s.at]));
  const gone = old.filter((o) => now.get(o.path) !== o.at);
  if (gone.length) await db.run(gone.map((o) => ({ sql: "DELETE FROM shots WHERE path = ?", params: [o.path] })));
  seen.set(Object.fromEntries(old.filter((o) => now.get(o.path) === o.at).map((o) => [o.path, o])));
  shots.set(list);
  if (reading) return;
  reading = true;
  try {
    // 一次四张，边读边出来
    for (let todo = list.filter((s) => !seen()[s.path]); todo.length; todo = todo.slice(4)) {
      const batch = todo.slice(0, 4);
      const found = await ask<Seen[]>("read", ...batch.map((s) => s.path));
      seen.update((all) => ({ ...all, ...Object.fromEntries(found.map((f) => [f.path, f])) }));
      await db.run(found.map((f) => ({ sql: "INSERT OR REPLACE INTO shots (path, at, text, image) VALUES (?, ?, ?, ?)", params: [f.path, now.get(f.path)!, f.text, f.image] })));
    }
  } finally {
    reading = false;
  }
}
const day = (at: number) => {
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  return days <= 0 ? say("今天", "Today") : days === 1 ? say("昨天", "Yesterday") : days < 7 ? say("这一周", "This week") : new Date(at).toLocaleDateString([], { year: "numeric", month: "long" });
};
const nameOf = (path: string) => path.split("/").at(-1)!;

function Library() {
  void load().catch((error: Error) => { toast(error.message, true); shots.set([]); });
  const can = signal<string[]>([]);
  void tools.can(["atlas.pin/file", "atlas.capture/edit", "atlas.beautify/make", "atlas.upload/send"]).then((have) => can.set(have));
  const find = () => {
    const words = searchText().trim().toLowerCase().split(/\s+/).filter(Boolean);
    const starred = (s: Shot) => Number(stars().includes(s.path));
    const all = shots() ?? [];
    return words.length ? all.filter((s) => { const text = `${nameOf(s.path)} ${seen()[s.path]?.text ?? ""}`.toLowerCase(); return words.every((w) => text.includes(w)); }) : [...all].sort((a, b) => starred(b) - starred(a) || b.at - a.at);
  };
  const hand = (id: string, title: string, s: Shot) => (can().includes(id) ? [{ title, run: async () => { closePanel(); await tools.open(id, { files: [s.path] }); } }] : []);
  const undo = async () => {
    await ask("back", ...trashed());
    trashed.set([]);
    await load();
  };
  return (
    <Grid<Shot>
      items={find()}
      loading={shots() === null}
      columns={4}
      cell={132}
      id={(s) => s.path}
      title={(s) => nameOf(s.path)}
      group={searchText() ? undefined : (s) => (stars().includes(s.path) ? say("收藏", "Starred") : day(s.at))}
      text={(s) => seen()[s.path]?.text ?? ""}
      selectFirst={searchText() !== ""}
      placeholder={say("搜图上的文字", "Search text in images")}
      status={trashed().length ? say("已移到废纸篓，按 ⌘Z 放回来", "Moved to the Trash. Press ⌘Z to put it back") : say(`${shots()?.length ?? 0} 张`, `${shots()?.length ?? 0} items`)}
      empty={searchText() ? say("没有哪张图上有这些字", "No image has that text") : say("还没有截图。截了就会出现在这里", "No captures yet. They appear here as you take them")}
      render={(s) => (
        <View style={{ flex: 1, padding: 6, gap: 4, alignItems: "center" }}>
          <If when={seen()[s.path]?.image} else={<View style={{ width: 140, height: 94 }} />}>{(src) => <Image src={src()} style={{ width: 140, height: 94, objectFit: "contain" }} />}</If>
          <Text style={{ fontSize: 11, numberOfLines: 1, color: colors().sub }}>{`${s.video ? say("录像 ", "Video ") : ""}${new Date(s.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}</Text>
        </View>
      )}
      actions={(s) => [
        { title: say("复制", "Copy"), run: async () => { await ask("copy", s.path); toast(say("已复制", "Copied")); closePanel(); } },
        { title: say("打开", "Open"), shortcut: "mod+o", run: () => ask("open", s.path) },
        ...(s.video ? [] : [...hand("atlas.capture/edit", say("标注", "Annotate"), s), ...hand("atlas.pin/file", say("贴在屏幕上", "Pin to screen"), s), ...hand("atlas.beautify/make", say("美化", "Beautify"), s)]),
        ...hand("atlas.upload/send", say("上传", "Upload"), s),
        { title: stars().includes(s.path) ? say("取消收藏", "Unstar") : say("收藏，不会被清掉", "Star, never clean up"), shortcut: "mod+d", run: () => stars.set(stars().includes(s.path) ? stars().filter((p) => p !== s.path) : [...stars(), s.path]) },
        { title: say("在访达里显示", "Show in Finder"), shortcut: "mod+shift+f", run: () => ask("reveal", s.path) },
        { title: say("移到废纸篓", "Move to Trash"), shortcut: "mod+backspace", run: async () => { trashed.set((await ask<string[][]>("trash", s.path)).flat()); await load(); } },
      ]}
      always={[...(trashed().length ? [{ title: say("放回来", "Put back"), shortcut: "mod+z", run: undo }] : []), { title: say("打开截图文件夹", "Open the captures folder"), run: () => ask("reveal") }]}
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
tool({ browse: { view: () => <Library /> } }, () => {
  const go = () => void tidy().catch((error: unknown) => console.warn(String(error)));
  go();
  setInterval(go, 86_400_000);
});
