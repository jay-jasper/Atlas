import { copyText, type EnvChange, type EnvFolder, type EnvVar, Form, List, openCommand, say, searchText, setChrome, shell, TextField, toast, tool, working } from "atlas-sdk";
import { effect, resource, signal } from "nsh";

const changed = signal(0);
const all = () => resource(() => ({ n: changed() }), () => shell.env());
const DOTS = "••••••••";
const sourceOf = (from: string) => (from === "user" ? say("当前用户", "Your account") : from === "machine" ? say("整台电脑", "This PC") : from);
/** 先读到真的才让改；改完告诉用户什么时候生效。 */
async function edit(what: EnvChange): Promise<void> {
  const job = shell.setEnv(what);
  await working(say("先试跑一遍启动文件", "Trying your startup files first"), job, () => job.stop());
  changed.update((n) => n + 1);
  toast(say("改好了，新开的终端里生效", "Done. It applies in new Terminal windows"));
}
/** 像密钥的不给这里，由 Atlas 直接放进剪贴板。 */
async function copy(v: EnvVar): Promise<void> {
  if (!v.secret) return copyText(v.value ?? "");
  await working(say("正在读", "Reading"), shell.copyEnv(v.name));
  toast(say("已复制，剪贴板历史不会记下来", "Copied. It stays out of clipboard history"));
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
      title={(v) => (v.off ? say(`${v.name}（已去掉）`, `${v.name} (removed)`) : `${v.name}=${v.secret ? DOTS : (v.value ?? "").replace(/\n/g, " ").slice(0, 120)}`)}
      detail={(v) => sourceOf(v.from)}
      selectFirst={searchText() !== ""}
      placeholder={say("找变量", "Find a variable")}
      status={data() ? say(`改动写在 ${data()!.file || "当前用户的环境变量"}`, `Changes go to ${data()!.file || "your account’s environment variables"}`) : ""}
      empty={data.error() ? String((data.error() as Error).message) : say("没有找到", "Nothing found")}
      actions={(v) => [
        ...(v.off ? [] : [{ title: say("复制值", "Copy value"), run: () => copy(v) }, ...(v.secret ? [{ title: say("看原文", "Show value"), shortcut: "mod+shift+v", run: () => working(say("正在读", "Reading"), shell.showEnv(v.name)) }] : []), { title: say("改", "Edit"), shortcut: "mod+e", run: () => openCommand("edit", { id: v.name, text: v.value }) }]),
        ...(v.mine ? [{ title: say("恢复原来的", "Undo this change"), run: () => edit({ revert: v.name }) }] : [{ title: say("去掉", "Remove"), shortcut: "mod+backspace", run: () => edit({ unset: v.name }) }]),
      ]}
      always={[{ title: say("新加一个", "Add a variable"), shortcut: "mod+n", run: () => openCommand("edit") }, { title: say("改 PATH", "Edit PATH"), run: () => openCommand("path") }]}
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
      title={(p) => p.dir || say("（空的，等于当前文件夹）", "(empty, means the current folder)")}
      detail={(p) => (p.off ? say("已去掉", "Removed") : !p.there ? say("文件夹不存在", "Folder doesn’t exist") : p.twice ? say("前面有过了", "Already listed above") : p.mine ? "Atlas" : "")}
      selectFirst={searchText() !== ""}
      placeholder={say("找文件夹", "Find a folder")}
      status={data() ? say("排在前面的先用", "Earlier folders win") : ""}
      empty={data.error() ? String((data.error() as Error).message) : say("没有找到", "Nothing found")}
      actions={(p) => (p.off
        ? [{ title: say("放回来", "Put it back"), run: () => edit({ keep: p.dir }) }]
        : [
            { title: say("复制", "Copy"), run: () => copyText(p.dir) },
            { title: say("挪到最前面", "Move to the front"), shortcut: "mod+shift+up", run: () => edit({ front: p.dir }) },
            { title: say("去掉", "Remove"), shortcut: "mod+backspace", run: () => edit({ drop: p.dir }) },
          ])}
      always={[{ title: say("加一个文件夹", "Add a folder"), shortcut: "mod+n", run: () => openCommand("folder") }]}
    />
  );
}
function Edit(props: { id?: string; text?: string }) {
  const name = signal(props.id ?? "");
  const value = signal(props.text ?? "");
  /** 在改一个盖住了的：原来的值不给这里，只能写新的。 */
  const hidden = props.id !== undefined && props.text === undefined;
  effect(() => setChrome({ search: false, title: props.id ?? say("新变量", "New variable"), actions: name().trim() && !(hidden && !value()) ? [{ title: say("存好", "Save"), shortcut: "mod+s", run: async () => { await edit({ set: { name: name().trim(), value: value() } }); await openCommand("vars"); } }] : [] }));
  return (
    <Form>
      <If when={!props.id}><TextField testID="name" label={say("名字", "Name")} value={name()} onChange={(v) => name.set(v)} placeholder="JAVA_HOME" autoFocus /></If>
      <TextField testID="value" label={hidden ? say("新的值，照原样存。原来的不显示", "New value, saved as written. The current one stays hidden") : say("值，照原样存，不会展开 $", "Value, saved as written. $ isn’t expanded")} value={value()} onChange={(v) => value.set(v)} lines={4} autoFocus={!!props.id} />
    </Form>
  );
}
function Add() {
  const dir = signal("");
  const go = (where: "front" | "back") => async () => { const path = dir().trim().replace(/(.)\/+$/, "$1"); await edit(where === "front" ? { front: path } : { back: path }); await openCommand("path"); };
  effect(() => setChrome({ search: false, title: say("加一个文件夹", "Add a folder"), actions: dir().trim() ? [{ title: say("放到最前面", "Add to the front"), shortcut: "mod+s", run: go("front") }, { title: say("放到最后面", "Add to the end"), run: go("back") }] : [] }));
  return <Form><TextField testID="dir" label={say("文件夹", "Folder")} value={dir()} onChange={(v) => dir.set(v)} placeholder="~/bin" autoFocus /></Form>;
}
tool({ vars: { view: () => <Vars /> }, path: { view: () => <Path /> }, edit: { view: (input) => <Edit id={input.id} text={input.text} /> }, folder: { view: () => <Add /> } });
