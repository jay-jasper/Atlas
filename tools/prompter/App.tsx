import { ask, closePanel, Form, List, openCommand, say, searchText, setChrome, setting, TextField, toast, tool } from "atlas-sdk";
import { effect, signal } from "nsh";
import { helper } from "../shared/helper";
import { saved } from "../shared/saved";

interface Script {
  id: string;
  title: string;
  text: string;
}
const scripts = saved<Script[]>("scripts", []);
const speed = saved("speed", 40);
const program = helper<{ paused?: boolean; speed?: number; end?: boolean }>("prompter", (m) => {
  if (m.speed) void speed.set(m.speed);
});
async function show(script: Script): Promise<void> {
  if (!script.text.trim()) return toast(say("这份稿是空的", "This script is empty"), true);
  closePanel();
  await program.send({ do: "open", text: script.text, size: Number(setting("size") ?? 28), width: Number(setting("width") ?? 560), speed: speed() });
}
const need = (what: string) => async () => {
  if (program.on()) await program.send({ do: what });
  else toast(say("提词器没有开着", "The teleprompter isn’t open"), true);
};
const minutes = (text: string) => {
  // 中文按字、英文按词，念得不快不慢
  const chinese = (text.match(/\p{Script=Han}/gu) ?? []).length;
  const words = (text.replace(/\p{Script=Han}/gu, " ").match(/[\p{L}\p{N}’']+/gu) ?? []).length;
  const s = Math.round((chinese / 240 + words / 140) * 60);
  return s < 60 ? say(`约 ${s} 秒`, `About ${s} s`) : say(`约 ${Math.round(s / 60)} 分钟`, `About ${Math.round(s / 60)} min`);
};
function All() {
  setChrome({ actions: [{ title: say("新写一份", "New script"), shortcut: "mod+n", run: () => openCommand("edit") }] });
  return (
    <List
      items={scripts().filter((s) => `${s.title} ${s.text}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(s) => s.id}
      title={(s) => s.title || say("没写标题", "Untitled")}
      detail={(s) => minutes(s.text)}
      text={(s) => s.text.slice(0, 80)}
      selectFirst={searchText() !== ""}
      placeholder={say("找一份稿", "Find a script")}
      empty={say("还没有稿子，按 ⌘N 写一份", "No scripts yet. Press ⌘N to write one")}
      actions={(s) => [
        { title: say("开始提词", "Start"), run: () => show(s) },
        { title: say("改", "Edit"), shortcut: "mod+e", run: () => openCommand("edit", { id: s.id }) },
        {
          title: say("删除", "Delete"), shortcut: "mod+backspace",
          async run() {
            if ((await ask(say(`删除“${s.title}”？`, `Delete “${s.title}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) === 0) await scripts.set(scripts().filter((x) => x.id !== s.id));
          },
        },
      ]}
    />
  );
}
function Edit(props: { id?: string }) {
  const old = scripts().find((s) => s.id === props.id);
  const title = signal(old?.title ?? "");
  const text = signal(old?.text ?? "");
  const store = async () => {
    const next = { id: old?.id ?? String(Date.now()), title: title().trim() || text().trim().split("\n")[0]!.slice(0, 30), text: text() };
    await scripts.set(old ? scripts().map((s) => (s.id === old.id ? next : s)) : [next, ...scripts()]);
    return next;
  };
  effect(() =>
    setChrome({
      search: false, title: old?.title ?? say("新稿子", "New script"), status: minutes(text()), unsaved: title() !== (old?.title ?? "") || text() !== (old?.text ?? ""),
      actions: text().trim()
        ? [
            { title: say("存好", "Save"), shortcut: "mod+s", run: async () => { await store(); await openCommand("scripts"); } },
            { title: say("存好并开始", "Save and start"), shortcut: "mod+enter", run: async () => show(await store()) },
          ]
        : [],
    }),
  );
  return (
    <Form>
      <TextField testID="title" label={say("标题", "Title")} value={title()} onChange={(v) => title.set(v)} />
      <TextField testID="text" label={say("稿子", "Script")} value={text()} onChange={(v) => text.set(v)} lines={16} autoFocus />
    </Form>
  );
}
tool({
  scripts: { view: () => <All /> },
  edit: { view: (input) => <Edit id={input.id} /> },
  pause: { run: need("pause") },
  faster: { run: need("faster") },
  slower: { run: need("slower") },
  back: { run: need("back") },
  close: { run: () => program.stop() },
});
