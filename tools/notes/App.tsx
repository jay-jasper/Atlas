import { type Action, Button, clipboard, colors, List, openCommand, say, searchText, setChrome, toast, tool, tools, widget } from "atlas-sdk";
import { cleanup, effect, type InputRef, resource, Scroll, signal, Text, View } from "nsh";
import { Input, TextView } from "nsh/base";
import "./abilities";
import { keepBar } from "./bar";
import { READ, tasks, toHtml } from "./rich";
import { ask, change, KEPT, type Note, round, show, titleOf } from "./store";
import { onReturn, toggle } from "./writing";

const RETRY_MS = 3000;
/** 邮件和文稿里贴出来是排好的，代码编辑器里贴出来是原文。 */
async function copy(text: string): Promise<void> {
  await clipboard.write({ text, html: toHtml(text) });
  toast(say("已复制，粘贴到邮件中会保留格式", "Copied. Formatting is kept when you paste into email"));
}
const bin = (id: string) => change("UPDATE notes SET gone = ? WHERE id = ?", [Date.now(), id]);
function Write(props: { id?: string; text?: string }) {
  const id = props.id ?? crypto.randomUUID();
  const text = signal<string | null>(null);
  const old = signal<Note | null>(null);
  const reading = signal(false);
  let input: InputRef | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  let told = false;
  const store = async () => {
    clearTimeout(timer);
    if (!dirty) return;
    dirty = false;
    const now = text() ?? "";
    // 写空了就当没写过
    if (!now.trim()) return change("DELETE FROM notes WHERE id = ?", [id]);
    await change("INSERT INTO notes (id, text, at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET text = excluded.text, at = excluded.at, gone = NULL", [id, now, Date.now()]).catch((error: Error) => {
      // 隔几秒再试，直到存上。关了界面也接着试，字还在这里
      dirty = true;
      timer = setTimeout(() => void store(), RETRY_MS);
      if (!told) toast(say(`未能保存，将继续重试：${error.message}`, `Couldn’t save. Still trying: ${error.message}`), true);
      told = true;
    });
    if (!dirty) told = false;
  };
  const type = (next: string) => {
    text.set(next);
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => void store(), 400);
  };
  /** 输入法正在选字。这时的回车是上屏，不是换行。 */
  let composing = false;
  let caret = 0;
  const typed = (next: string) => {
    const before = text() ?? "";
    type(next);
    if (composing || next.length !== before.length + 1) return;
    // 有的系统先说文字变了，光标后到，等它到了再看
    setTimeout(() => {
      const edit = !composing && text() === next ? onReturn(before, next, caret) : null;
      if (!edit) return;
      if (edit.from !== edit.to) input?.setSelection(edit.from, edit.to);
      input?.insertText(edit.text);
    }, 0);
  };
  const tick = (index: number, checked: boolean) => {
    const next = toggle(text()!, tasks(text()!), index, checked);
    if (next === null) toast(say("此方框需要在原文中修改，请选择“编辑”", "This box has to be changed in the text. Choose “Edit”"), true);
    else type(next);
  };
  cleanup(() => void store());
  void ask("id = ?", [id]).then(([found]) => {
    old.set(found ?? null);
    text.set(found?.text ?? "");
    if (props.text) type([found?.text, props.text].filter(Boolean).join("\n\n"));
    setTimeout(() => input?.focus(), 0);
  }, (error: Error) => toast(error.message, true));
  effect(() => {
    const has = !!text()?.trim();
    const pinned = !!old()?.pinned;
    setChrome({
      search: false, title: has ? titleOf(text()!) : say("新笔记", "New note"), status: has ? say(`${[...text()!.replace(/\s/g, "")].length} 字，已自动保存`, `${text()!.trim().split(/\s+/).length} words, saved as you type`) : say("直接输入，自动保存", "Just type. Notes save automatically"),
      actions: [
        { title: say("新笔记", "New note"), shortcut: "mod+n", run: () => openCommand("write") },
        ...(has ? [
          { title: reading() ? say("编辑", "Edit") : say("预览", "Preview"), shortcut: "mod+shift+p", run: () => reading.set(!reading()) },
          { title: pinned ? say("取消置顶", "Unpin") : say("置顶", "Pin"), run: async () => { await store(); await change("UPDATE notes SET pinned = ? WHERE id = ?", [pinned ? 0 : 1, id]); old.set((await ask("id = ?", [id]))[0] ?? null); } },
          { title: say("复制全部", "Copy all"), shortcut: "mod+shift+c", run: () => copy(text()!) },
          { title: say("删除（30 天内可恢复）", "Delete (recoverable for 30 days)"), shortcut: "mod+shift+backspace", run: async () => { await store(); await bin(id); await openCommand("list"); } },
        ] : []),
        { title: say("全部笔记", "All notes"), shortcut: "mod+l", run: () => openCommand("list") },
      ],
    });
  });
  return (
    <View style={{ flex: 1 }}>
      <If when={text() !== null}>
        <If when={!reading()} else={<Scroll style={{ flex: 1 }}><View style={{ padding: 20 }}><TextView markdown={text()!} options={READ} selectable onTaskPress={({ index, checked }) => tick(index, checked)} styles={{ root: { fontSize: 15, lineHeight: 23, color: colors().text } }} /></View></Scroll>}>
          <Input ref={(node: InputRef) => (input = node)} testID="note" multiline autoFocus autoCorrect={false} accessibilityLabel={say("笔记", "Note")} placeholder={say("输入内容", "Write something")} value={text()!} onChange={(event: { value: string }) => typed(event.value)} onSelectionChange={({ end }) => (caret = end)} onCompositionChange={(event) => (composing = event.composing)}
            style={{ flex: 1, padding: 20, fontSize: 15, lineHeight: 23, color: colors().text, outlineWidth: 0 }} />
        </If>
      </If>
    </View>
  );
}
function All(props: { gone?: boolean }) {
  const found = resource(() => ({ n: round(), typed: searchText() }), async ({ typed }) => {
    const like = `%${typed.trim().replace(/[\\%_]/g, "\\$&")}%`;
    return await ask(`gone IS ${props.gone ? "NOT NULL" : "NULL"} AND text LIKE ? ESCAPE '\\'`, [like]);
  });
  const actions = (n: Note): Action[] => props.gone ? [
    { title: say("恢复", "Restore"), run: () => change("UPDATE notes SET gone = NULL WHERE id = ?", [n.id]) },
    { title: say("彻底删除", "Delete permanently"), run: () => change("DELETE FROM notes WHERE id = ?", [n.id]) },
  ] : [
    { title: say("打开", "Open"), run: () => openCommand("write", { id: n.id }) },
    { title: say("复制全部", "Copy all"), shortcut: "mod+shift+c", run: () => copy(n.text) },
    { title: n.pinned ? say("取消置顶", "Unpin") : say("置顶", "Pin"), run: () => change("UPDATE notes SET pinned = ? WHERE id = ?", [n.pinned ? 0 : 1, n.id]) },
    { title: say("删除（30 天内可恢复）", "Delete (recoverable for 30 days)"), shortcut: "mod+backspace", run: () => bin(n.id) },
  ];
  return (
    <List
      items={found() ?? []}
      loading={found.loading() && !found()}
      id={(n) => n.id}
      title={(n) => titleOf(n.text)}
      detail={(n) => (n.gone ? say(`${Math.max(1, KEPT - Math.floor((Date.now() - n.gone) / 86_400_000))} 天后永久删除`, `Days left: ${Math.max(1, KEPT - Math.floor((Date.now() - n.gone) / 86_400_000))}`) : `${n.pinned ? say("已置顶  ", "Pinned  ") : ""}${new Date(Number(n.at)).toLocaleDateString()}`)}
      preview={(n) => <Scroll style={{ flex: 1 }}><Text style={{ padding: 16, fontSize: 13, lineHeight: 20, color: colors().text }}>{n.text}</Text></Scroll>}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索笔记", "Search notes")}
      empty={found.error() ? (found.error() as Error).message : searchText() ? say("没有找到", "Nothing found") : props.gone ? say("没有已删除的笔记", "No deleted notes") : say("还没有笔记", "No notes yet")}
      actions={actions}
      always={props.gone ? [] : [{ title: say("新笔记", "New note"), shortcut: "mod+n", run: () => openCommand("write") }, { title: say("已删除的笔记", "Deleted notes"), run: () => openCommand("gone") }]}
    />
  );
}
/** 别的工具按编号打开一条，例如待办里关联的。 */
function Linked(props: { id: string }) {
  const found = resource(() => ({ n: round() }), async () => (await ask("id = ?", [props.id]))[0] ?? null);
  const restore = () => change("UPDATE notes SET gone = NULL WHERE id = ?", [props.id]);
  effect(() => {
    if (found() && !found()!.gone) return;
    setChrome({ search: false, title: say("关联的笔记", "Linked note"), actions: [{ title: say("全部笔记", "All notes"), run: () => openCommand("list") }] });
  });
  return (
    <If when={found() && !found()!.gone} else={
      <View style={{ padding: 20, gap: 12, alignItems: "flex-start" }}>
        <Text style={{ fontSize: 14, lineHeight: 21, color: colors().sub }}>{found.loading() ? "" : found.error() ? (found.error() as Error).message : found()?.gone ? say(`“${titleOf(found()!.text)}”已删除`, `“${titleOf(found()!.text)}” was deleted`) : say("这台电脑上没有这条笔记。它可能已永久删除，或保存在另一台电脑上", "This note isn’t on this computer. It may have been permanently deleted, or saved on another one")}</Text>
        <If when={found()?.gone}><Button title={say("恢复", "Restore")} onPress={() => void restore()} /></If>
      </View>
    }>
      <Write id={props.id} />
    </If>
  );
}
/** 替待办选一条笔记，选好了交回去。 */
function Pick(props: { ask: string }) {
  const { id, title } = JSON.parse(props.ask) as { id: string; title: string };
  const found = resource(() => ({ typed: searchText() }), async ({ typed }) => {
    const like = `%${typed.trim().replace(/[\\%_]/g, "\\$&")}%`;
    return await ask("gone IS NULL AND text LIKE ? ESCAPE '\\'", [like]);
  });
  return (
    <List
      items={found() ?? []}
      loading={found.loading() && !found()}
      id={(n) => n.id}
      title={(n) => titleOf(n.text)}
      detail={(n) => new Date(Number(n.at)).toLocaleDateString()}
      selectFirst={searchText() !== ""}
      placeholder={say(`选择要关联到“${title}”的笔记`, `Choose a note to link to “${title}”`)}
      empty={found.error() ? (found.error() as Error).message : searchText() ? say("没有找到", "Nothing found") : say("还没有笔记", "No notes yet")}
      actions={(n) => [{ title: say("关联此笔记", "Link this note"), run: async () => { if (!(await tools.open("atlas.todo/link", { text: JSON.stringify({ id, note: n.id, title: titleOf(n.text) }) }))) throw new Error(say("“待办”未安装或已停用", "To-do isn’t installed or is turned off")); } }]}
      always={[{ title: say("新笔记", "New note"), shortcut: "mod+n", run: () => openCommand("write") }]}
    />
  );
}
widget.onPick((id) => openCommand("write", { id }));
tool({ write: { view: (input) => <Write id={input.id} text={input.text} /> }, list: { view: () => <All /> }, gone: { view: () => <All gone /> }, open: { view: (input) => <Linked id={input.text ?? ""} /> }, pick: { view: (input) => <Pick ask={input.text ?? "{}"} /> } }, () => {
  keepBar();
  void show();
});
