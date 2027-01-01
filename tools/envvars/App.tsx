import { copyText, type EnvChange, type EnvFolder, type EnvVar, Form, List, openCommand, say, searchText, setChrome, shell, TextField, toast, tool, working } from "atlas-sdk";
import { effect, resource, signal } from "nsh";

const changed = signal(0);
const all = () => resource(() => ({ n: changed() }), () => shell.env());
const DOTS = "••••••••";
const sourceOf = (from: string) => (from === "user" ? say("当前用户", "Your account") : from === "machine" ? say("所有用户", "All users") : from);
/** 先读到真的才让改；改完告诉用户什么时候生效。 */
async function edit(what: EnvChange): Promise<void> {
  const job = shell.setEnv(what);
  await working(say("正在检查启动文件", "Checking your startup files"), job, () => job.stop());
  changed.update((n) => n + 1);
  toast(say("已更改，在新打开的终端窗口中生效", "Changed. It applies in new Terminal windows"));
}
/** 像密钥的不给这里，由 Atlas 直接放进剪贴板。 */
async function copy(v: EnvVar): Promise<void> {
  if (!v.secret) return copyText(v.value ?? "");
  await working(say("正在读取", "Reading"), shell.copyEnv(v.name));
  toast(say("已复制，不会记入剪贴板历史", "Copied. It stays out of clipboard history"));
}
function Vars() {
  const data = all();
  type Row = EnvVar & { off?: boolean };
  const rows = (): Row[] => [...(data()?.vars ?? []), ...(data()?.unset ?? []).map((name) => ({ name, value: "", from: "Atlas", mine: true, off: true }))];
  return (
    <List
      items={rows().filter((v) => `${v.name} ${v.value ?? ""}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={data.loading() && !data()}
      id={(v) => v.name}
      title={(v) => (v.off ? say(`${v.name}（已移除）`, `${v.name} (removed)`) : `${v.name}=${v.secret ? DOTS : (v.value ?? "").replace(/\n/g, " ").slice(0, 120)}`)}
      detail={(v) => sourceOf(v.from)}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索变量", "Search variables")}
      status={data() ? say(`更改保存到 ${data()!.file || "当前用户的环境变量"}`, `Changes go to ${data()!.file || "your account’s environment variables"}`) : ""}
      empty={data.error() ? String((data.error() as Error).message) : say("未找到结果", "Nothing found")}
      actions={(v) => [
        ...(v.off ? [] : [{ title: say("复制值", "Copy value"), run: () => copy(v) }, ...(v.secret ? [{ title: say("显示值", "Show value"), shortcut: "mod+shift+v", run: () => working(say("正在读取", "Reading"), shell.showEnv(v.name)) }] : []), { title: say("编辑", "Edit"), shortcut: "mod+e", run: () => openCommand("edit", { id: v.name, text: v.value }) }]),
        ...(v.mine ? [{ title: say("撤销此更改", "Undo this change"), run: () => edit({ revert: v.name }) }] : [{ title: say("移除", "Remove"), shortcut: "mod+backspace", run: () => edit({ unset: v.name }) }]),
      ]}
      always={[{ title: say("添加变量", "Add variable"), shortcut: "mod+n", run: () => openCommand("edit") }, { title: say("编辑 PATH", "Edit PATH"), run: () => openCommand("path") }]}
    />
  );
}
function Path() {
  const data = all();
  type Row = EnvFolder & { off?: boolean; key: string };
  const rows = (): Row[] => [...(data()?.path ?? []).map((p, n) => ({ ...p, key: `${n} ${p.dir}` })), ...(data()?.drop ?? []).map((dir) => ({ dir, there: true, twice: false, mine: true, off: true, key: `off ${dir}` }))];
  return (
    <List
      items={rows().filter((p) => p.dir.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={data.loading() && !data()}
      id={(p) => p.key}
      title={(p) => p.dir || say("（空，表示当前文件夹）", "(empty, means the current folder)")}
      detail={(p) => (p.off ? say("已移除", "Removed") : !p.there ? say("文件夹不存在", "Folder doesn’t exist") : p.twice ? say("与前面重复", "Already listed above") : p.mine ? "Atlas" : "")}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索文件夹", "Search folders")}
      status={data() ? say("靠前的文件夹优先", "Earlier folders take priority") : ""}
      empty={data.error() ? String((data.error() as Error).message) : say("未找到结果", "Nothing found")}
      actions={(p) => (p.off
        ? [{ title: say("恢复", "Restore"), run: () => edit({ keep: p.dir }) }]
        : [
            { title: say("复制", "Copy"), run: () => copyText(p.dir) },
            { title: say("移到最前", "Move to front"), shortcut: "mod+shift+up", run: () => edit({ front: p.dir }) },
            { title: say("移除", "Remove"), shortcut: "mod+backspace", run: () => edit({ drop: p.dir }) },
          ])}
      always={[{ title: say("添加文件夹", "Add folder"), shortcut: "mod+n", run: () => openCommand("folder") }]}
    />
  );
}
function Edit(props: { id?: string; text?: string }) {
  const name = signal(props.id ?? "");
  const value = signal(props.text ?? "");
  /** 在改一个盖住了的：原来的值不给这里，只能写新的。 */
  const hidden = props.id !== undefined && props.text === undefined;
  effect(() => setChrome({ search: false, title: props.id ?? say("新变量", "New variable"), actions: name().trim() && !(hidden && !value()) ? [{ title: say("保存", "Save"), shortcut: "mod+s", run: async () => { await edit({ set: { name: name().trim(), value: value() } }); await openCommand("vars"); } }] : [] }));
  return (
    <Form>
      <If when={!props.id}><TextField testID="name" label={say("名称", "Name")} value={name()} onChange={(v) => name.set(v)} placeholder="JAVA_HOME" autoFocus /></If>
      <TextField testID="value" label={hidden ? say("新值（按原样保存，当前值不显示）", "New value (saved as written, current value hidden)") : say("值（按原样保存，不展开 $）", "Value (saved as written, $ isn’t expanded)")} value={value()} onChange={(v) => value.set(v)} lines={4} autoFocus={!!props.id} />
    </Form>
  );
}
function Add() {
  const dir = signal("");
  const go = (where: "front" | "back") => async () => { const path = dir().trim().replace(/(.)\/+$/, "$1"); await edit(where === "front" ? { front: path } : { back: path }); await openCommand("path"); };
  effect(() => setChrome({ search: false, title: say("添加文件夹", "Add folder"), actions: dir().trim() ? [{ title: say("添加到最前", "Add to front"), shortcut: "mod+s", run: go("front") }, { title: say("添加到最后", "Add to end"), run: go("back") }] : [] }));
  return <Form><TextField testID="dir" label={say("文件夹", "Folder")} value={dir()} onChange={(v) => dir.set(v)} placeholder="~/bin" autoFocus /></Form>;
}
tool({ vars: { view: () => <Vars /> }, path: { view: () => <Path /> }, edit: { view: (input) => <Edit id={input.id} text={input.text} /> }, folder: { view: () => <Add /> } });
