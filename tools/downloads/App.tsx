import { type Action, ask, clipboard, closePanel, files, type Input, insert, List, say, searchText, selection, toast, tool, why } from "atlas-sdk";
import { cleanup, effect, Image, platform, signal, untracked } from "nsh";
import { nameOf } from "../shared/files";
import { saved } from "../shared/saved";
import { sizeText } from "../shared/units";

interface Row { path: string; at: number; size: number; kind: string; tags: string[] }
interface Found { rows: Row[]; icons: Record<string, string | null> }
const DOWNLOADS = "~/Downloads";
/** 还没下完的。 */
const PARTIAL = ["crdownload", "download", "part", "partial", "tmp", "opdownload", "aria2"];
/** 系统的打印窗口和访达的标签，只有 Mac 有。 */
const mac = platform.os === "macos";
const PRINTS = ["pdf", "png", "jpg", "jpeg", "heic", "gif", "tiff", "webp", "txt", "md", "rtf"];
const endOf = (name: string) => /[^.]\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
/** 同一种文件图标一样，只取一次。 */
const icons: Record<string, string | null> = {};
/** 按放进来的时间，新的在前。解压出来的文件自己的日期可能是几年前，所以不看它。 */
async function newest(): Promise<Row[]> {
  const all = (await files.list(DOWNLOADS)).filter((one) => !PARTIAL.includes(endOf(one.name)));
  return all.sort((a, b) => b.added - a.added).slice(0, 300).map((one) => ({ path: one.path, at: one.added, size: one.size, kind: endOf(one.name) || (one.folder ? "/" : ""), tags: [] }));
}
async function list(): Promise<Found> {
  const rows = await newest();
  const missing = [...new Map(rows.filter((row) => !(row.kind in icons)).map((row) => [row.kind, row.path]))];
  if (missing.length) (await files.icons(missing.map(([, path]) => path))).forEach((icon, n) => (icons[missing[n]![0]] = icon));
  // 读不到标签不碍事，照样列出来
  const tags = mac && rows.length ? await files.tags(rows.map((row) => row.path)).catch(() => []) : [];
  return { rows: rows.map((row, n) => ({ ...row, tags: tags[n] ?? [] })), icons };
}
/** 上次删掉的，按 ⌘Z 放回来。 */
const undone = signal<string | null>(null);
/** 上次移到一半断了电或者崩了，问到的就是那一批。 */
const halfway = signal(false);
void files.unfinished().then((half) => {
  if (!half || undone()) return;
  undone.set(half.undo);
  halfway.set(true);
}, () => {});
/** 移进去过的文件夹，最近的在前。 */
const places = saved<string[]>("places", []);

async function latest(): Promise<Row> {
  const rows = await newest();
  const row = rows[0];
  if (!row) throw new Error(say("“下载”文件夹是空的", "Your Downloads folder is empty"));
  return row;
}
/** 系统没让 Atlas 替用户按键，就复制好，让用户自己按。 */
async function paste(paths: string[]): Promise<void> {
  const { copied } = await insert({ files: paths });
  if (copied) toast(say("已复制，按 ⌘V 粘贴。在“系统设置 › 隐私与安全性 › 辅助功能”中允许 Atlas 后，可直接粘贴。", "Copied. Press ⌘V to paste. Allow Atlas under System Settings › Privacy & Security › Accessibility to paste directly."));
}
/** 十秒内再按一次，贴前一个；中间又下载了新的就从头来。 */
let pasted = { at: 0, first: "", step: 0 };
async function pasteNext(): Promise<void> {
  const rows = await newest();
  const again = Date.now() - pasted.at < 10_000 && rows[0]?.path === pasted.first;
  const step = again ? pasted.step + 1 : 0;
  const row = rows[step];
  if (!row) throw new Error(step ? say("没有更早的下载", "No earlier downloads") : say("“下载”文件夹是空的", "Your Downloads folder is empty"));
  pasted = { at: Date.now(), first: rows[0]!.path, step };
  await paste([row.path]);
}
async function trash(paths: string[]): Promise<void> {
  const { undo, failed } = await files.trash(paths);
  undone.set(undo);
  halfway.set(false);
  if (failed.length) toast(say(`${failed.length} 个文件未能移到废纸篓`, `${failed.length} couldn’t be moved to the Trash`), true);
}
async function back(): Promise<void> {
  const { missed } = await files.undo(undone()!);
  if (missed.length) toast(say(`${missed.length} 个文件未能放回原处，请在废纸篓中查看`, `${missed.length} couldn’t be put back. Look in the Trash`), true);
  undone.set(null);
}
const ago = (at: number) => {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  return minutes < 1 ? say("刚刚", "just now") : minutes < 60 ? say(`${minutes} 分钟前`, `${minutes} min ago`) : minutes < 1440 ? say(`${Math.floor(minutes / 60)} 小时前`, `${Math.floor(minutes / 60)} h ago`) : new Date(at).toLocaleDateString();
};

function Downloads() {
  const found = signal<Found | null>(null);
  /** 正在给这些文件挑文件夹。 */
  const moving = signal<string[] | null>(null);
  /** 正在给这些文件打标签。 */
  const tagging = signal<Row[] | null>(null);
  const load = async () => found.set(await list().catch((error: Error) => { toast(error.message, true); return { rows: [], icons: {} }; }));
  void load();
  const rows = () => {
    const words = searchText().trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (found()?.rows ?? []).filter((r) => { const name = [nameOf(r.path), ...r.tags].join(" ").toLowerCase(); return words.every((w) => name.includes(w)); });
  };
  return (
    <If when={!moving() && !tagging()} else={moving() ? <Folders files={moving()!} done={() => { moving.set(null); void load(); }} /> : <Tags files={tagging()!} known={[...new Set((found()?.rows ?? []).flatMap((r) => r.tags))]} done={() => { tagging.set(null); void load(); }} />}>
      <List<Row>
        items={rows()}
        loading={found() === null}
        id={(r) => r.path}
        title={(r) => nameOf(r.path)}
        detail={(r) => `${r.tags.length ? `${r.tags.join(say("、", ", "))}  ` : ""}${r.size ? `${sizeText(r.size)}  ` : ""}${ago(r.at)}`}
        icon={(r) => <Image src={found()!.icons[r.kind] ?? ""} style={{ width: 24, height: 24 }} />}
        selectFirst={searchText() !== ""}
        multiple
        placeholder={say("搜索下载的文件", "Search downloads")}
        status={undone() && halfway() ? say("上次移动中断。按 ⌘Z 放回原处", "The last move was interrupted. Press ⌘Z to put the files back") : undone() ? say("已移到废纸篓。按 ⌘Z 放回原处", "Moved to the Trash. Press ⌘Z to put it back") : ""}
        empty={found() === null ? "" : say("没有文件", "No files")}
        actions={(r, all): Action[] => {
          const paths = (all.length ? all : [r]).map((one) => one.path);
          return [
            { title: say("粘贴到之前的应用", "Paste into previous app"), run: () => paste(paths) },
            { title: say("打开", "Open"), shortcut: "mod+o", run: async () => { closePanel(); await files.launch(paths); } },
            { title: say("复制", "Copy"), shortcut: "mod+shift+c", run: async () => { await clipboard.write({ files: paths }); toast(say("已复制", "Copied")); } },
            { title: say("移到…", "Move to…"), shortcut: "mod+shift+m", run: () => moving.set(paths) },
            ...(mac ? [{ title: say("标签…", "Tags…"), shortcut: "mod+t", run: () => tagging.set(all.length ? all : [r]) }] : []),
            ...(mac && paths.length === 1 && PRINTS.includes(r.kind) ? [{ title: say("打印…", "Print…"), shortcut: "mod+p", run: async () => { closePanel(); await files.print(r.path); } }] : []),
            { title: say("在访达中显示", "Show in Finder"), shortcut: "mod+shift+f", run: async () => { closePanel(); await files.reveal(paths); } },
            { title: say("移到废纸篓", "Move to Trash"), shortcut: "mod+backspace", run: async () => { await trash(paths); await load(); } },
          ];
        }}
        always={undone() ? [{ title: say("放回原处", "Put back"), shortcut: "mod+z", run: async () => { await back(); await load(); } }] : []}
      />
    </If>
  );
}

/** 一条一个标签，选了就加上或去掉；打的字不在里面就是新建一个。 */
function Tags(props: { files: Row[]; known: string[]; done: () => void }) {
  const has = signal(props.files.map((row) => row.tags));
  const all = (tag: string) => has().every((tags) => tags.includes(tag));
  const typed = () => searchText().trim();
  const items = () => {
    const known = [...new Set([...has().flat(), ...props.known])].filter((tag) => tag.toLowerCase().includes(typed().toLowerCase()));
    return typed() && !known.includes(typed()) ? [...known, typed()] : known;
  };
  const turn = async (tag: string) => {
    const off = all(tag);
    const next = has().map((tags) => (off ? tags.filter((one) => one !== tag) : [...new Set([...tags, tag])]));
    for (const [n, row] of props.files.entries()) await files.setTags(row.path, next[n]!);
    has.set(next);
  };
  return (
    <List<string>
      items={items()}
      id={(tag) => tag}
      title={(tag) => tag}
      detail={(tag) => (all(tag) ? say("已添加", "Added") : has().some((tags) => tags.includes(tag)) ? say("部分已添加", "On some") : props.known.includes(tag) ? "" : say("新标签", "New tag"))}
      selectFirst={typed() !== ""}
      placeholder={props.files.length === 1 ? say(`为“${nameOf(props.files[0]!.path).slice(0, 24)}”添加标签`, `Tag “${nameOf(props.files[0]!.path).slice(0, 24)}”`) : say(`为 ${props.files.length} 个文件添加标签`, `Tag ${props.files.length} files`)}
      empty={say("输入标签名称，例如“工作”", "Enter a tag name, such as “Work”")}
      actions={(tag) => [{ title: all(tag) ? say("移除", "Remove") : say("添加", "Add"), run: () => turn(tag) }, { title: say("完成", "Done"), shortcut: "mod+enter", run: props.done }]}
    />
  );
}
function Folders(props: { files: string[]; done: () => void }) {
  const found = signal<string[]>([]);
  void places.ready;
  effect(() => {
    const text = searchText().trim();
    // 打字停一下再找，旧的结果不盖新的
    const wait = setTimeout(async () => {
      const got = text ? await files.find(text, { folders: true }).catch((error: Error) => { toast(error.message, true); return []; }) : [];
      if (untracked(() => searchText().trim()) === text) found.set(got);
    }, text ? 150 : 0);
    cleanup(() => clearTimeout(wait));
  });
  const go = async (folder: string) => {
    const there = await files.info(props.files.map((path) => `${folder}/${nameOf(path)}`));
    const same = there.filter((one) => !one.gone && !props.files.includes(one.path)).map((one) => one.name);
    let how: "keep" | "replace" = "keep";
    if (same.length) {
      const answer = await ask(say(`该文件夹中已有${same.length === 1 ? `“${same[0]}”` : ` ${same.length} 个同名文件`}`, same.length === 1 ? `“${same[0]}” is already there` : `${same.length} files with the same names are already there`), [say("保留两者", "Keep both"), say("替换（旧文件移到废纸篓）", same.length === 1 ? "Replace (old file goes to the Trash)" : "Replace (old files go to the Trash)"), say("取消", "Cancel")]);
      if (answer !== 0 && answer !== 1) return;
      how = answer === 1 ? "replace" : "keep";
    }
    const { failed } = await files.move(props.files.map((from) => ({ from, into: folder })), { same: how });
    if (failed.length) throw new Error(why(failed[0]!.why));
    await places.set([folder, ...places().filter((p) => p !== folder)].slice(0, 12));
    toast(say(`已移到“${nameOf(folder)}”`, `Moved to “${nameOf(folder)}”`));
    props.done();
  };
  return (
    <List<string>
      items={searchText().trim() ? found() : places()}
      id={(p) => p}
      title={(p) => nameOf(p)}
      detail={(p) => p.replace(/^\/Users\/[^/]+/, "~").split("/").slice(0, -1).join("/")}
      selectFirst={searchText() !== ""}
      placeholder={props.files.length === 1 ? say(`将“${nameOf(props.files[0]!).slice(0, 24)}”移到…`, `Move “${nameOf(props.files[0]!).slice(0, 24)}” to…`) : say(`将 ${props.files.length} 个文件移到…`, `Move ${props.files.length} files to…`)}
      empty={searchText().trim() ? say("未找到此名称的文件夹", "No folder with that name") : say("输入文件夹名称", "Enter a folder name")}
      actions={(p) => [{ title: say("移到这里", "Move here"), run: () => go(p) }, { title: say("在访达中显示", "Show in Finder"), shortcut: "mod+shift+f", run: () => files.reveal(p) }]}
    />
  );
}
function Send(props: { input: Input }) {
  const chosen = signal<string[] | null>(props.input.files ?? null);
  if (!chosen()) void selection.read().then((s) => chosen.set(s.files ?? []), (error: Error) => { toast(error.message, true); chosen.set([]); });
  return (
    <If when={chosen()?.length} else={<List<string> items={[]} loading={chosen() === null} id={(p) => p} title={(p) => p} actions={() => []} selectFirst={false} empty={chosen() === null ? "" : say("请先在访达中选择文件", "Select files in Finder first")} />}>
      <Folders files={chosen()!} done={closePanel} />
    </If>
  );
}
tool({
  list: { view: () => <Downloads /> },
  paste: { run: pasteNext },
  open: { run: async () => { await files.launch((await latest()).path); } },
  copy: { run: async () => { const row = await latest(); await clipboard.write({ files: [row.path] }); toast(say(`已复制“${nameOf(row.path)}”`, `Copied “${nameOf(row.path)}”`)); } },
  trash: { run: async () => { const row = await latest(); await trash([row.path]); toast(say(`已将“${nameOf(row.path)}”移到废纸篓`, `Moved “${nameOf(row.path)}” to the Trash`)); } },
  send: { view: (input) => <Send input={input} /> },
});
