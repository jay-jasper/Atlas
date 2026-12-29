import { type Action, ask, closePanel, type Input, List, program, say, searchText, selection, toast, tool } from "atlas-sdk";
import { cleanup, effect, Image, signal, untracked } from "nsh";
import { nameOf } from "../shared/files";
import { saved } from "../shared/saved";
import { sizeText } from "../shared/units";

interface Row { path: string; at: number; size: number; kind: string }
interface Found { rows: Row[]; icons: Record<string, string> }
const run = <T,>(...args: string[]) => program.json<T>("downloads", args, { seconds: 60 });
const list = () => run<Found>("list");
/** 上次移走或删掉的：原来在哪、现在在哪。 */
const undone = signal<string[]>([]);
/** 移进去过的文件夹，最近的在前。 */
const places = saved<string[]>("places", []);

async function latest(skip = 0): Promise<Row> {
  const { rows } = await list();
  const row = rows[skip];
  if (!row) throw new Error(skip ? say("前面没有了", "No earlier downloads") : say("“下载”文件夹是空的", "Your Downloads folder is empty"));
  return row;
}
/** 粘贴要“辅助功能”权限；没有就复制好，让用户自己按。 */
async function paste(paths: string[]): Promise<void> {
  try {
    await run("paste", ...paths);
  } catch (error) {
    if ((error as Error).message !== "access") throw error;
    await run("copy", ...paths);
    toast(say("已复制，按 ⌘V 粘贴。在“系统设置 › 隐私与安全性 › 辅助功能”里允许 Atlas，就能直接贴", "Copied. Press ⌘V to paste. Allow Atlas under System Settings › Privacy & Security › Accessibility to paste directly"));
  }
}
/** 十秒内再按一次，贴前一个；中间又下载了新的就从头来。 */
let pasted = { at: 0, first: "", step: 0 };
async function pasteNext(): Promise<void> {
  const { rows } = await list();
  const again = Date.now() - pasted.at < 10_000 && rows[0]?.path === pasted.first;
  const step = again ? pasted.step + 1 : 0;
  const row = rows[step];
  if (!row) throw new Error(step ? say("前面没有了", "No earlier downloads") : say("“下载”文件夹是空的", "Your Downloads folder is empty"));
  pasted = { at: Date.now(), first: rows[0]!.path, step };
  await paste([row.path]);
}
async function trash(paths: string[]): Promise<void> {
  undone.set((await run<string[][]>("trash", ...paths)).flat());
}
async function back(): Promise<void> {
  await run("back", ...undone());
  undone.set([]);
}
const ago = (at: number) => {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  return minutes < 1 ? say("刚刚", "just now") : minutes < 60 ? say(`${minutes} 分钟前`, `${minutes} min ago`) : minutes < 1440 ? say(`${Math.floor(minutes / 60)} 小时前`, `${Math.floor(minutes / 60)} h ago`) : new Date(at).toLocaleDateString();
};

function Downloads() {
  const found = signal<Found | null>(null);
  /** 正在给这些文件挑文件夹。 */
  const moving = signal<string[] | null>(null);
  const load = async () => found.set(await list().catch((error: Error) => { toast(error.message, true); return { rows: [], icons: {} }; }));
  void load();
  const rows = () => {
    const words = searchText().trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (found()?.rows ?? []).filter((r) => { const name = nameOf(r.path).toLowerCase(); return words.every((w) => name.includes(w)); });
  };
  return (
    <If when={!moving()} else={<Folders files={moving()!} done={() => { moving.set(null); void load(); }} />}>
      <List<Row>
        items={rows()}
        loading={found() === null}
        id={(r) => r.path}
        title={(r) => nameOf(r.path)}
        detail={(r) => `${r.size ? `${sizeText(r.size)}  ` : ""}${ago(r.at)}`}
        icon={(r) => <Image src={found()!.icons[r.kind]!} style={{ width: 24, height: 24 }} />}
        selectFirst={searchText() !== ""}
        multiple
        placeholder={say("找下载过的文件", "Search downloads")}
        status={undone().length ? say("已移到废纸篓，按 ⌘Z 放回来", "Moved to the Trash. Press ⌘Z to put it back") : ""}
        empty={found() === null ? "" : say("没有文件", "No files")}
        actions={(r, all): Action[] => {
          const paths = (all.length ? all : [r]).map((one) => one.path);
          return [
            { title: say("粘贴到刚才的应用", "Paste into the app you were using"), run: async () => { closePanel(); await new Promise((done) => setTimeout(done, 200)); await paste(paths); } },
            { title: say("打开", "Open"), shortcut: "mod+o", run: async () => { closePanel(); await run("open", ...paths); } },
            { title: say("复制", "Copy"), shortcut: "mod+shift+c", run: async () => { await run("copy", ...paths); toast(say("已复制", "Copied")); } },
            { title: say("移到…", "Move to…"), shortcut: "mod+m", run: () => moving.set(paths) },
            { title: say("在访达里显示", "Show in Finder"), shortcut: "mod+shift+f", run: async () => { closePanel(); await run("reveal", ...paths); } },
            { title: say("移到废纸篓", "Move to Trash"), shortcut: "mod+backspace", run: async () => { await trash(paths); await load(); } },
          ];
        }}
        always={undone().length ? [{ title: say("放回来", "Put back"), shortcut: "mod+z", run: async () => { await back(); await load(); } }] : []}
      />
    </If>
  );
}

function Folders(props: { files: string[]; done: () => void }) {
  const found = signal<string[]>([]);
  void places.ready;
  effect(() => {
    const text = searchText().trim();
    // 打字停一下再找，旧的结果不盖新的
    const wait = setTimeout(async () => {
      const got = text ? await run<string[]>("folders", text).catch(() => []) : [];
      if (untracked(() => searchText().trim()) === text) found.set(got);
    }, text ? 150 : 0);
    cleanup(() => clearTimeout(wait));
  });
  const go = async (folder: string) => {
    const same = await run<string[]>("same", folder, ...props.files);
    let how = "keep";
    if (same.length) {
      const answer = await ask(say(`那里已经有${same.length === 1 ? `“${same[0]}”` : ` ${same.length} 个同名的`}`, same.length === 1 ? `“${same[0]}” is already there` : `${same.length} files with the same names are already there`), [say("两个都留", "Keep both"), say("换掉旧的，旧的进废纸篓", "Replace, and trash the old one"), say("取消", "Cancel")]);
      if (answer !== 0 && answer !== 1) return;
      how = answer === 1 ? "replace" : "keep";
    }
    await run("move", how, folder, ...props.files);
    await places.set([folder, ...places().filter((p) => p !== folder)].slice(0, 12));
    toast(say(`移到“${nameOf(folder)}”了`, `Moved to ${nameOf(folder)}`));
    props.done();
  };
  return (
    <List<string>
      items={searchText().trim() ? found() : places()}
      id={(p) => p}
      title={(p) => nameOf(p)}
      detail={(p) => p.replace(/^\/Users\/[^/]+/, "~").split("/").slice(0, -1).join("/")}
      selectFirst={searchText() !== ""}
      placeholder={props.files.length === 1 ? say(`把“${nameOf(props.files[0]!).slice(0, 24)}”移到哪个文件夹`, `Move “${nameOf(props.files[0]!).slice(0, 24)}” to which folder`) : say(`把 ${props.files.length} 个文件移到哪个文件夹`, `Move ${props.files.length} files to which folder`)}
      empty={searchText().trim() ? say("没找到这个名字的文件夹", "No folder with that name") : say("打文件夹的名字", "Type a folder’s name")}
      actions={(p) => [{ title: say("移到这里", "Move here"), run: () => go(p) }, { title: say("在访达里显示", "Show in Finder"), shortcut: "mod+shift+f", run: () => run("reveal", p) }]}
    />
  );
}
function Send(props: { input: Input }) {
  const files = signal<string[] | null>(props.input.files ?? null);
  if (!files()) void selection.read().then((s) => files.set(s.files ?? []), (error: Error) => { toast(error.message, true); files.set([]); });
  return (
    <If when={files()?.length} else={<List<string> items={[]} loading={files() === null} id={(p) => p} title={(p) => p} actions={() => []} selectFirst={false} empty={files() === null ? "" : say("先在访达里选中文件", "Select files in Finder first")} />}>
      <Folders files={files()!} done={closePanel} />
    </If>
  );
}
const first = async (word: string) => { await run(word, (await latest()).path); };
tool({
  list: { view: () => <Downloads /> },
  paste: { run: pasteNext },
  open: { run: () => first("open") },
  copy: { run: async () => { const row = await latest(); await run("copy", row.path); toast(say(`已复制“${nameOf(row.path)}”`, `Copied “${nameOf(row.path)}”`)); } },
  trash: { run: async () => { const row = await latest(); await trash([row.path]); toast(say(`“${nameOf(row.path)}”进废纸篓了`, `Moved “${nameOf(row.path)}” to the Trash`)); } },
  send: { view: (input) => <Send input={input} /> },
});
