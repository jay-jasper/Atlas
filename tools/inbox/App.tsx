import { type Action, colors, copyText, db, List, openCommand, program, say, searchText, selection, setSearchText, toast, tool, widget } from "atlas-sdk";
import { resource, Scroll, signal, Text } from "nsh";
import { nameOf } from "../shared/files";

interface Item {
  id: string;
  kind: "file" | "link" | "text";
  /** 文件在哪、网址，或者那段文字。文件只记在哪，不复制。 */
  body: string;
  at: number;
  done: number | null;
}
/** 做完的留几天。 */
const KEPT = 30;
const ready = db.run([
  { sql: "CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL, done INTEGER)" },
  { sql: "DELETE FROM items WHERE done < ?", params: [Date.now() - KEPT * 86_400_000] },
]);
const round = signal(0);
const all = async (where: string) => { await ready; return (await db.query<Record<string, unknown>>(`SELECT * FROM items WHERE ${where}`)) as unknown as Item[]; };
async function change(rows: { sql: string; params: (string | number | null)[] }[]): Promise<void> {
  await ready;
  await db.run(rows);
  round.update((n) => n + 1);
  await show();
}
const titleOf = (i: Item) => (i.kind === "file" ? nameOf(i.body) : i.body.trim().split("\n")[0]!.slice(0, 100));
async function show(): Promise<void> {
  const left = await all("done IS NULL ORDER BY at DESC");
  widget.set({ rows: left.slice(0, 5).map((i) => ({ id: i.id, title: titleOf(i) })), note: left.length ? String(left.length) : "", empty: say("都处理完了", "All done") });
}
/** 已经在里面、还没处理的不再加一遍。 */
async function add(got: { text?: string; files?: string[] }): Promise<void> {
  const text = got.text?.trim();
  const fresh: Pick<Item, "kind" | "body">[] = got.files?.length ? got.files.map((body) => ({ kind: "file" as const, body })) : text ? [{ kind: /^https?:\/\/\S+$/.test(text) ? "link" : "text", body: text }] : [];
  if (!fresh.length) return toast(say("先选中文件、网址或文字", "Select a file, link or some text first"), true);
  const have = new Set((await all("done IS NULL")).map((i) => i.body));
  const rows = fresh.filter((f) => !have.has(f.body));
  await change(rows.map((r, n) => ({ sql: "INSERT INTO items (id, kind, body, at) VALUES (?, ?, ?, ?)", params: [crypto.randomUUID(), r.kind, r.body, Date.now() + n] })));
  toast(rows.length ? say(`放进收件箱了，还有 ${have.size + rows.length} 件没处理`, `Added. ${have.size + rows.length} to go`) : say("已经在收件箱里了", "Already in your inbox"));
}
const finish = (i: Item, done: boolean) => change([{ sql: "UPDATE items SET done = ? WHERE id = ?", params: [done ? Date.now() : null, i.id] }]);
function All(props: { done?: boolean }) {
  const found = resource(async () => {
    round();
    const rows = await all(props.done ? "done IS NOT NULL ORDER BY done DESC" : "done IS NULL ORDER BY at DESC");
    const paths = rows.filter((r) => r.kind === "file").map((r) => r.body);
    const gone = paths.length ? await program.json<string[]>("inbox", ["gone"], { input: JSON.stringify(paths) }) : [];
    return { rows, gone: new Set(gone) };
  });
  const rows = () => (found()?.rows ?? []).filter((i) => i.body.toLowerCase().includes(searchText().trim().toLowerCase()));
  const kind = (i: Item) => (found()?.gone.has(i.body) ? say("文件不在了", "File is gone") : { file: say("文件", "File"), link: say("网址", "Link"), text: say("文字", "Text") }[i.kind]);
  const actions = (i: Item): Action[] => [
    ...(props.done ? [{ title: say("放回没处理的", "Move back"), run: () => finish(i, false) }] : i.kind === "text" ? [{ title: say("复制", "Copy"), run: () => copyText(i.body) }] : [{ title: say("打开", "Open"), run: () => program.json("inbox", ["open", i.body]) }]),
    ...(props.done ? [] : [{ title: say("处理完了", "Done"), shortcut: "mod+d", run: () => finish(i, true) }]),
    ...(i.kind === "file" ? [{ title: say("在访达里显示", "Show in Finder"), run: () => program.json("inbox", ["reveal", i.body]) }] : i.kind === "link" ? [{ title: say("复制网址", "Copy link"), shortcut: "mod+shift+c", run: () => copyText(i.body) }] : []),
    { title: say("从收件箱拿掉", "Remove"), shortcut: "mod+backspace", run: () => change([{ sql: "DELETE FROM items WHERE id = ?", params: [i.id] }]) },
  ];
  return (
    <List
      items={rows()}
      loading={found.loading() && !found()}
      id={(i) => i.id}
      title={titleOf}
      detail={(i) => `${kind(i)}  ${new Date(Number(i.at)).toLocaleDateString()}`}
      preview={(i) => <Scroll style={{ flex: 1 }}><Text style={{ padding: 16, fontSize: 13, lineHeight: 20, color: colors().text }}>{i.body}</Text></Scroll>}
      selectFirst={searchText() !== ""}
      placeholder={say("找，或者写一条要做的", "Find, or type something to do")}
      empty={found.error() ? (found.error() as Error).message : props.done ? say("还没有处理完的", "Nothing done yet") : searchText() ? say("没有找到。按 ⌘N 把它加进来", "Nothing found. Press ⌘N to add it") : say("都处理完了", "All done")}
      actions={actions}
      always={props.done ? [] : [
        ...(searchText().trim() ? [{ title: say(`加上“${searchText().trim().slice(0, 30)}”`, `Add “${searchText().trim().slice(0, 30)}”`), shortcut: "mod+n", run: async () => { const text = searchText(); setSearchText(""); await add({ text }); } }] : []),
        { title: say("处理完的", "Finished items"), run: () => openCommand("done") },
      ]}
    />
  );
}
widget.onPick((id) => all("done IS NULL").then((rows) => rows.find((r) => r.id === id)).then((i) => (i && i.kind !== "text" ? program.json("inbox", ["open", i.body]) : openCommand("list"))));
tool({
  list: { view: () => <All /> },
  done: { view: () => <All done /> },
  add: { run: async (input) => add(input.files?.length || input.text ? input : await selection.read()) },
}, () => void show());
