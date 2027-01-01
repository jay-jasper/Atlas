import { apps, ask, clipboard, colors, commands, copyText, Form, List, menuBar, openCommand, say, searchText, selection, setChrome, TextField, toast, tool, visit } from "atlas-sdk";
import { effect, signal, Text } from "nsh";
import { saved } from "../shared/saved";
import { byUse, menuOf } from "./bar";
import { Glance } from "./Glance";
import { fill, type Hole, holesOf, type Link, placeOf, STARTERS, tidyTarget, writeDate } from "./links";

const links = saved<Link[] | null>("links", null);
const START = STARTERS.map((link, i) => ({ ...link, id: `starter-${i}` }));
const list = () => links() ?? START;
/** 每条打开过几次。 */
const uses = saved<Record<string, number>>("uses", {});
const often = () => byUse(list(), uses());
const byId = (id: string) => list().find((link) => link.id === id);

/** 每条链接也是一条命令，在 Atlas 里能直接搜到、设快捷键。 */
const asks = (link: Link) => holesOf(link.target).filter((hole) => hole.kind === "ask");
/** 搜索框边上最多放三格，再多就打开表单。 */
const inline = (link: Link) => (asks(link).length <= 3 ? asks(link).map((hole, n) => ({ id: `a${n}`, title: hole.name })) : []);
const register = (link: Link) => commands.save({ id: link.id, title: link.name, arguments: inline(link), keywords: [link.target.replace(/^https?:\/\/(www\.)?/, "").split("/")[0]!], icon: "assets/all.svg" });
async function save(link: Link): Promise<void> {
  const before = list();
  await links.set(before.some((l) => l.id === link.id) ? before.map((l) => (l.id === link.id ? link : l)) : [...before, link]);
  if (!(await register(link))) toast(say("已保存，但未能添加到 Atlas 搜索", "Saved, but it couldn’t be added to Atlas search"), true);
}
async function remove(link: Link): Promise<void> {
  if ((await ask(say(`删除“${link.name}”？`, `Delete “${link.name}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) !== 0) return;
  await links.set(list().filter((l) => l.id !== link.id));
  await commands.delete(link.id);
}

async function open(target: string): Promise<void> {
  const to = placeOf(target);
  if (!(await (to.app ? apps.open(to.place) : visit(to.place)))) throw new Error(say(`无法打开：${target}`, `Couldn’t open ${target}`));
}
/** 填好了打开，记一次。删掉的不留着。 */
async function reach(link: Link, values: Record<string, string>): Promise<void> {
  await open(fill(link.target, values));
  const all = { ...(await uses.ready), [link.id]: (uses()[link.id] ?? 0) + 1 };
  await uses.set(Object.fromEntries(list().flatMap(({ id }) => (all[id] ? [[id, all[id]!]] : []))));
}
/** 固定的几个空先填好；选中内容要先收起面板才读得到。 */
async function known(link: Link): Promise<Record<string, string>> {
  const values: Record<string, string> = {};
  for (const hole of holesOf(link.target)) {
    if (hole.kind === "date") values[hole.raw] = writeDate(new Date(), hole.name);
    else if (hole.kind === "clipboard") values[hole.raw] = ((await clipboard.current()) ?? "").trim();
    else if (hole.kind === "selection") values[hole.raw] = ((await selection.read()).text ?? "").trim();
    if (hole.kind !== "ask" && !values[hole.raw]) throw new Error(hole.kind === "selection" ? say("没有选中文字", "No text is selected") : say("剪贴板中没有文字", "There’s no text on the clipboard"));
  }
  return values;
}
async function go(link: Link, args: Record<string, string> = {}): Promise<void> {
  const given = Object.fromEntries(asks(link).map((hole, n) => [hole.raw, args[`a${n}`] ?? ""]));
  if (Object.values(given).some((value) => !value)) return void openCommand("go", { id: link.id });
  await reach(link, { ...(await known(link)), ...given });
}

/** 只有一个空：打在搜索框里，回车就开。 */
function One(props: { link: Link; hole: Hole; text?: string }) {
  effect(() => {
    const typed = searchText().trim() || props.text?.trim() || "";
    setChrome({
      title: props.link.name, placeholder: `${props.link.name}：${props.hole.name}`,
      actions: typed ? [{ title: say("打开", "Open"), run: async () => reach(props.link, { ...(await known(props.link)), [props.hole.raw]: typed }) }] : [],
    });
  });
  return (
    <List
      items={searchText().trim() ? [searchText().trim()] : []}
      id={(typed) => typed}
      title={(typed) => `${props.link.name}：${typed}`}
      selectFirst
      placeholder={props.hole.name}
      empty={props.link.target}
      actions={(typed) => [{ title: say("打开", "Open"), run: async () => reach(props.link, { ...(await known(props.link)), [props.hole.raw]: typed }) }]}
    />
  );
}
function Many(props: { link: Link; holes: Hole[] }) {
  const values = signal<Record<string, string>>({});
  const full = () => props.holes.every((hole) => values()[hole.raw]?.trim());
  effect(() => setChrome({ search: false, title: props.link.name, actions: full() ? [{ title: say("打开", "Open"), run: async () => reach(props.link, { ...(await known(props.link)), ...values() }) }] : [] }));
  return (
    <Form>
      <Each of={props.holes}>
        {(hole, i) => <TextField testID={hole().name} label={hole().name} value={values()[hole().raw] ?? ""} onChange={(text) => values.update((all) => ({ ...all, [hole().raw]: text }))} autoFocus={i() === 0} />}
      </Each>
    </Form>
  );
}
function Go(props: { id?: string }) {
  if (!props.id) return <All />;
  const link = byId(props.id ?? "");
  const holes = link ? asks(link) : [];
  if (!link) return <Text style={{ padding: 24, fontSize: 13, color: colors().sub }}>{say("这条链接已删除", "This link was deleted")}</Text>;
  return holes.length === 1 ? <One link={link} hole={holes[0]!} /> : <Many link={link} holes={holes} />;
}

function Edit(props: { id?: string; text?: string }) {
  const old = props.id ? byId(props.id) : undefined;
  const name = signal(old?.name ?? "");
  const target = signal(old?.target ?? props.text?.trim() ?? "");
  const changed = () => name() !== (old?.name ?? "") || target() !== (old?.target ?? "");
  effect(() => {
    const ready = name().trim() && target().trim();
    setChrome({
      search: false, title: old ? say("编辑快捷链接", "Edit quick link") : say("新建快捷链接", "New quick link"), unsaved: changed(),
      actions: ready ? [{ title: say("保存", "Save"), run: async () => {
        await links.ready;
        await save({ id: old?.id ?? `link-${Date.now().toString(36)}`, name: name().trim(), target: tidyTarget(target()) });
        openCommand("all");
      } }] : [],
    });
  });
  const holes = () => holesOf(target()).filter((hole) => hole.kind === "ask").map((hole) => hole.name);
  return (
    <Form>
      <TextField testID="name" label={say("名称", "Name")} value={name()} onChange={(v) => name.set(v)} autoFocus />
      <TextField
        testID="target" label={say("网址、文件夹或应用的位置", "Address of a website, folder or app")} value={target()} onChange={(v) => target.set(v)} lines={3}
        placeholder="https://example.com/search?q={关键词}"
        note={holes().length
          ? say(`打开时需要输入：${holes().join("、")}`, `Asks for: ${holes().join(", ")}`)
          : say("需要输入的位置写成 {名称}，可以有多个。{选中内容}、{剪贴板}、{日期} 会自动填写", "Write {name} where you want to be asked for text. You can use several. {selection}, {clipboard} and {date} are filled in for you")}
      />
    </Form>
  );
}

function All() {
  const shown = () => {
    const wanted = searchText().trim().toLowerCase();
    return list().filter((link) => `${link.name} ${link.target}`.toLowerCase().includes(wanted));
  };
  return (
    <List
      items={shown()}
      id={(link) => link.id}
      title={(link) => link.name}
      detail={(link) => link.target.replace(/^https?:\/\/(www\.)?/, "")}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索快捷链接", "Search quick links")}
      empty={say("没有找到", "Nothing found")}
      actions={(link) => [
        { title: say("打开", "Open"), run: () => go(link) },
        { title: say("编辑", "Edit"), shortcut: "mod+enter", run: () => openCommand("new", { id: link.id }) },
        { title: say("复制链接", "Copy link"), run: () => copyText(link.target) },
        { title: say("删除", "Delete"), run: () => remove(link) },
      ]}
      always={[
        { title: say("新建", "New"), shortcut: "mod+n", run: () => openCommand("new") },
        { title: say("全部添加到 Atlas 搜索", "Add all to Atlas search"), run: async () => {
          await links.set(list());
          for (const link of list()) await register(link);
          toast(say("已添加，输入名称即可搜索", "Added. Type a name to find one"));
        } },
      ]}
    />
  );
}

const ready = () => Promise.all([links.ready, uses.ready]);
menuBar.panel(() => <Glance ready={ready} links={often()} open={(link) => go(link)} />, { width: 300 });
menuBar.onItem(async (id) => {
  await ready();
  const link = byId(id.slice("go ".length));
  if (link) await go(link);
});
tool(
  { all: { view: () => <All /> }, new: { view: (input) => <Edit id={input.id} text={input.text} /> }, go: { view: (input) => <Go id={input.id} /> } },
  () => void ready().then(() => effect(() => { if (menuBar.on()) menuBar.menu(menuOf(often())); }), (error: unknown) => console.warn(String(error))),
  async (id, { args }) => {
    await links.ready;
    const link = byId(id);
    if (link) await go(link, args);
  },
);
