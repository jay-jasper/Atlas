import { ask, Form, List, menuBar, openCommand, say, searchText, setChrome, system, TextField, toast, tool } from "atlas-sdk";
import { effect, resource, signal, Text, View } from "nsh";
import { colors } from "atlas-sdk";
import { saved } from "../shared/saved";
import { barNow, menuOf } from "./bar";
import { wrong } from "./lines";

interface Plan {
  id: string;
  name: string;
  text: string;
  on: boolean;
}
const plans = saved<Plan[]>("plans", []);
/** 点图标关掉的是哪几套，再点照它打开。 */
const last = saved<string[]>("last", []);
const read = () => system.hosts();
/** 写成了才记下来开没开，不然界面和真的对不上。 */
async function apply(next: Plan[], base?: string): Promise<void> {
  const same = JSON.stringify(plans().filter((p) => p.on).map((p) => [p.name, p.text])) === JSON.stringify(next.filter((p) => p.on).map((p) => [p.name, p.text]));
  if (!same || base !== undefined) {
    await system.setHosts(next.filter((p) => p.on).map(({ name, text }) => ({ name, text })), base);
    toast(say("Hosts 已更新，DNS 缓存已清除", "Hosts updated and DNS cache cleared"));
  }
  await plans.set(next);
}
const flip = (id: string) => apply(plans().map((p) => (p.id === id ? { ...p, on: !p.on } : p)));
/** 系统正在要密码时又点，等这一次做完。 */
let going: Promise<void> | undefined;
const once = (run: () => Promise<void>) => (going ??= run().finally(() => { going = undefined; }));
async function toggle(): Promise<void> {
  await Promise.all([plans.ready, last.ready]);
  const on = plans().filter((p) => p.on).map((p) => p.id);
  if (on.length) {
    await apply(plans().map((p) => ({ ...p, on: false })));
    return last.set(on);
  }
  if (!plans().length) return openCommand("edit");
  const back = plans().length === 1 ? [plans()[0]!.id] : last().filter((id) => plans().some((p) => p.id === id));
  // 好几套又不知道要哪套，让用户挑
  if (!back.length) return openCommand("list");
  await apply(plans().map((p) => ({ ...p, on: back.includes(p.id) })));
}
const count = (text: string) => text.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).length;
function All() {
  type Row = { id: string; plan?: Plan };
  const rows = (): Row[] => [...plans().map((plan) => ({ id: plan.id, plan })), { id: "base" }];
  const title = (r: Row) => r.plan?.name ?? say("系统原有的 Hosts", "Original hosts file");
  return (
    <List
      items={rows().filter((r) => `${title(r)} ${r.plan?.text ?? ""}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(r) => r.id}
      title={title}
      detail={(r) => (r.plan ? `${r.plan.on ? say("已打开", "On") : say("已关闭", "Off")}${say("，", ", ")}${say(`${count(r.plan.text)} 行`, `${count(r.plan.text)} line${count(r.plan.text) === 1 ? "" : "s"}`)}` : say("一直生效", "Always on"))}
      preview={(r) => <Look text={r.plan?.text} />}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索方案、域名或地址", "Search sets, domains or addresses")}
      empty={say("未找到方案", "No sets found")}
      actions={(r) =>
        r.plan
          ? [
              { title: r.plan.on ? say("关闭", "Turn off") : say("打开", "Turn on"), run: () => flip(r.id) },
              { title: say("编辑…", "Edit…"), shortcut: "mod+e", run: () => openCommand("edit", { id: r.id }) },
              { title: say("删除", "Delete"), shortcut: "mod+backspace", run: async () => { if ((await ask(say(`删除“${r.plan!.name}”？`, `Delete “${r.plan!.name}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) === 0) await apply(plans().filter((p) => p.id !== r.id)); } },
            ]
          : [{ title: say("编辑…", "Edit…"), run: () => openCommand("edit", { id: "base" }) }]
      }
      always={[{ title: say("新建方案…", "New set…"), shortcut: "mod+n", run: () => openCommand("edit") }, { title: say("恢复备份…", "Restore a backup…"), run: () => openCommand("backups") }]}
    />
  );
}
function Look(props: { text?: string }) {
  const file = resource(async () => props.text ?? (await read()).base);
  return <View style={{ padding: 16 }}><Text style={{ fontFamily: "Menlo, ui-monospace", fontSize: 12, lineHeight: 18, color: colors().text }}>{file.error() ? String(file.error()) : (file() ?? "").slice(0, 4000)}</Text></View>;
}
function Edit(props: { id?: string }) {
  const base = props.id === "base";
  const old = plans().find((p) => p.id === props.id);
  const name = signal(old?.name ?? "");
  const text = signal<string | null>(base ? null : (old?.text ?? "127.0.0.1 "));
  const first = signal(old?.text ?? "");
  const bad = signal<number[]>([]);
  const problem = signal("");
  // 读不到就不让改，免得拿空的盖掉
  if (base) read().then((r) => (text.set(r.base), first.set(r.base)), (error: Error) => problem.set(error.message));
  effect(() => {
    const now = text();
    // 停下来再说，不然刚打一半就说写错了
    const timer = setTimeout(() => bad.set(now === null ? [] : wrong(now)), 250);
    return () => clearTimeout(timer);
  });
  const store = async () => {
    if (base) await apply(plans(), text()!);
    else {
      const next = { id: old?.id ?? String(Date.now()), name: name().trim() || say("未命名", "Untitled"), text: text()!, on: old?.on ?? true };
      await apply(old ? plans().map((p) => (p.id === old.id ? next : p)) : [...plans(), next]);
    }
    await openCommand("list");
  };
  effect(() =>
    setChrome({
      search: false, title: base ? say("系统原有的 Hosts", "Original hosts file") : old?.name ?? say("新方案", "New set"), unsaved: text() !== null && text() !== first() && !!old,
      status: problem() || (bad().length ? say(`第 ${bad().slice(0, 5).join("、")} 行格式不正确`, `Check line${bad().length === 1 ? "" : "s"} ${bad().slice(0, 5).join(", ")}`) : say("生效时需要输入管理员密码", "Applying changes needs an administrator password")),
      actions: text() === null || bad().length ? [] : [{ title: old && !old.on ? say("保存", "Save") : say("保存并生效", "Save and apply"), shortcut: "mod+s", run: store }],
    }),
  );
  return (
    <Form>
      <If when={!base}><TextField testID="name" label={say("名称", "Name")} value={name()} onChange={(v) => name.set(v)} /></If>
      <If when={text() !== null}><TextField testID="text" label={say("每行一条：地址、空格、域名", "One per line: address, space, domain")} value={text()!} onChange={(v) => text.set(v)} lines={16} autoFocus /></If>
    </Form>
  );
}
function Backups() {
  const all = resource(read);
  return (
    <List
      items={all()?.backups ?? []}
      loading={all.loading()}
      id={(b) => b}
      title={(b) => b}
      selectFirst={false}
      status={say("备份保留 15 天", "Backups are kept for 15 days")}
      empty={all.error() ? String(all.error()) : say("还没有备份。每次更改前会自动备份。", "No backups yet. One is made before every change.")}
      actions={(b) => [{
        title: say("恢复此备份", "Restore this backup"),
        async run() {
          await system.restoreHosts(b);
          // 备份里开着哪些方案，跟着写回去的文件走
          const now = (await read()).all;
          await plans.set(plans().map((p) => ({ ...p, on: now.includes(p.text.trim()) && now.includes(`# ${p.name}\n`) })));
          toast(say("已恢复", "Restored"));
        },
      }]}
    />
  );
}
menuBar.onItem((id) => once(async () => { await plans.ready; await flip(id.slice("flip ".length)); }));
tool({ list: { view: () => <All /> }, toggle: { run: () => once(toggle) }, edit: { view: (input) => <Edit id={input.id} /> }, backups: { view: () => <Backups /> } }, () => {
  // 没读到以前不写，免得说成一套都没有
  void plans.ready.then(() => effect(() => {
    if (!menuBar.on()) return;
    menuBar.set(barNow(plans()));
    menuBar.menu(menuOf(plans()));
  }));
});
