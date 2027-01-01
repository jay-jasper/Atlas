import { ask, colors, files, handleBack, type Level, List, openCommand, say, searchText, setSearchText, toast, tool, type Tree, type TreeState } from "atlas-sdk";
import { cleanup, signal, Text, View } from "nsh";
import { here as paths } from "../shared/paths";
import { sizeText } from "../shared/units";
import { inside } from "./data";
import { Room } from "./Desk";

type Row = Level["rows"][number];
function Show(props: { path?: string }) {
  const level = signal<Level | null>(null);
  const now = signal<TreeState | null>(null);
  const problem = signal("");
  const disk = signal<{ all: number; free: number } | null>(null);
  let tree: Tree | undefined;
  /** 正看着哪个文件夹，空的是最外面。 */
  let here: string | undefined;
  /** 树留在 Atlas 那边，这里只问正看着的这一层。 */
  const look = async () => {
    const [mine, path] = [tree, here];
    const next = await tree?.inside(path).catch(() => undefined);
    if (mine !== tree || path !== here) return;
    if (next) level.set(next);
    // 重新扫过以后这个文件夹没了，回到最外面
    else if (path !== undefined && now()?.done) await go(undefined);
  };
  const go = (path: string | undefined) => { here = path; return look(); };
  const start = (path: string) => {
    tree?.stop();
    here = undefined;
    level.set(null);
    now.set(null);
    problem.set("");
    disk.set(null);
    tree = files.scan(path, (state) => { now.set(state); void look(); }, (why) => { problem.set(why || say("扫描中断", "The scan stopped partway")); });
    files.space(path).then(disk.set, () => {});
  };
  start(props.path ?? "/");
  cleanup(() => { tree?.stop(); tree = undefined; handleBack(undefined); });
  const into = (r: Row) => { setSearchText(""); void go(inside(level()!.path, r.name)); };
  handleBack(() => {
    const up = level()?.up;
    if (!up) return false;
    setSearchText("");
    void go(up);
    return true;
  });
  const trash = async (r: Row) => {
    const [mine, path] = [tree!, inside(level()!.path, r.name)];
    if ((await ask(say(`将“${r.name}”（${sizeText(r.size)}）移到废纸篓？`, `Move “${r.name}” (${sizeText(r.size)}) to the Trash?`), [say("移到废纸篓", "Move to Trash"), say("取消", "Cancel")])) !== 0) return;
    const { kept } = await mine.tidy([path]);
    if (kept[0]) toast(kept[0].why, true);
    else toast(say(`“${r.name}”已移到废纸篓，清空后释放空间`, `“${r.name}” is in the Trash. Empty it to free the space`));
    await look();
  };
  /** 正看着哪个文件夹，就在哪个里找；还在最外面就让用户再选。 */
  const find = (id: string) => openCommand("desk", { id, ...(level()?.up ? { files: [level()!.path] } : {}) });
  const most = () => level()?.rows[0]?.size ?? 1;
  const count = () => now()!.files.toLocaleString();
  return (
    <List
      items={(level()?.rows ?? []).filter((r) => r.name.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={!level() && !problem()}
      id={(r) => r.name}
      title={(r) => r.name}
      detail={(r) => sizeText(r.size)}
      icon={(r) => (
        <View style={{ width: 56, height: 8, borderRadius: 4, backgroundColor: colors().fill }}>
          <View style={{ width: Math.max(2, (56 * r.size) / Math.max(most(), 1)), height: 8, borderRadius: 4, backgroundColor: colors().sub }} />
        </View>
      )}
      selectFirst={searchText() !== ""}
      placeholder={level()?.path ?? ""}
      header={
        <View style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 2 }}>
          <Text style={{ fontSize: 13, color: colors().text, numberOfLines: 1 }}>{level() ? `${level()!.path}  ${sizeText(level()!.size)}` : ""}</Text>
          <Text style={{ fontSize: 12, color: colors().sub }}>
            {[
              now() && !problem() ? (now()!.done ? say(`共 ${count()} 个文件`, `${count()} files`) : now()!.round > 1 ? say(`扫描曾中断，正在重新扫描，已检查 ${count()} 个文件`, `It was interrupted. Scanning again, ${count()} files so far`) : say(`正在扫描，已检查 ${count()} 个文件`, `Scanning, ${count()} files so far`)) : "",
              disk() ? say(`磁盘剩余 ${sizeText(disk()!.free)}`, `${sizeText(disk()!.free)} free on disk`) : "",
              level()?.small ? say(`此处的小文件共 ${sizeText(level()!.small)}`, `small files here total ${sizeText(level()!.small)}`) : "",
            ].filter(Boolean).join(say("，", ", "))}
          </Text>
        </View>
      }
      status={now()?.blocked ? say(`${now()!.blocked} 个文件夹因权限不足无法读取，未计入`, `${now()!.blocked} ${now()!.blocked === 1 ? "folder" : "folders"} couldn’t be read and ${now()!.blocked === 1 ? "isn’t" : "aren’t"} counted`) : ""}
      empty={problem() || (now()?.done ? say("此处没有大文件", "No large files here") : "")}
      actions={(r) => [
        ...(r.folder ? [{ title: say("打开", "Open"), run: () => into(r) }] : []),
        { title: say("在访达中显示", "Show in Finder"), run: () => files.reveal(inside(level()!.path, r.name)) },
        { title: say("移到废纸篓", "Move to Trash"), shortcut: "mod+backspace", run: () => trash(r) },
      ]}
      always={[
        { title: say("查找重复文件", "Find duplicate files"), run: () => find("twins") },
        { title: say("查看长期未用的大文件", "See large untouched files"), run: () => find("old") },
        { title: say("扫描指定文件夹…", "Scan a folder…"), shortcut: "mod+o", run: async () => { const [path] = await files.pick({ folders: true, files: false }); if (path) start(path); } },
        ...(now()?.blocked && !paths.windows ? [{ title: say("允许 Atlas 读取所有文件夹", "Let Atlas read every folder"), run: () => files.askAccess() }] : []),
      ]}
    />
  );
}
tool({
  show: { view: (input) => <Show path={(input as { files?: string[] }).files?.[0]} /> },
  desk: { window: { title: () => say("占用空间的文件", "Files taking up space"), width: 940, height: 680, minWidth: 780, minHeight: 480, view: (input) => <Room at={input.id} path={(input as { files?: string[] }).files?.[0]} /> } },
  old: { run: (input) => openCommand("desk", { ...input, id: "old" }) },
});
