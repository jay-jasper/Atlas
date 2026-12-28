import { ask, Form, List, openCommand, program, say, searchText, setChrome, TextField, toast, tool } from "atlas-sdk";
import { effect, resource, signal, Text, View } from "nsh";
import { colors } from "atlas-sdk";
import { saved } from "../shared/saved";

interface Plan {
  id: string;
  name: string;
  text: string;
  on: boolean;
}
const plans = saved<Plan[]>("plans", []);
const read = () => program.json<{ base: string; all: string; backups: string[] }>("hosts", ["read"]);
/** 写成了才记下来开没开，不然界面和真的对不上。 */
async function apply(next: Plan[], base?: string): Promise<void> {
  const same = JSON.stringify(plans().filter((p) => p.on).map((p) => [p.name, p.text])) === JSON.stringify(next.filter((p) => p.on).map((p) => [p.name, p.text]));
  if (!same || base !== undefined) {
    await program.json("hosts", ["apply"], { input: JSON.stringify({ base, plans: next.filter((p) => p.on).map(({ name, text }) => ({ name, text })) }), seconds: 300 });
    toast(say("Hosts 改好了，DNS 缓存也清了", "Hosts updated and DNS cache cleared"));
  }
  await plans.set(next);
}
const count = (text: string) => text.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).length;
function All() {
  type Row = { id: string; plan?: Plan };
  const rows = (): Row[] => [...plans().map((plan) => ({ id: plan.id, plan })), { id: "base" }];
  const title = (r: Row) => r.plan?.name ?? say("系统原来的 Hosts", "Original hosts file");
  const flip = (r: Row) => apply(plans().map((p) => (p.id === r.id ? { ...p, on: !p.on } : p)));
  return (
    <List
      items={rows().filter((r) => `${title(r)} ${r.plan?.text ?? ""}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(r) => r.id}
      title={title}
      detail={(r) => (r.plan ? `${r.plan.on ? say("开着", "On") : say("关着", "Off")}，${say(`${count(r.plan.text)} 行`, `${count(r.plan.text)} lines`)}` : say("一直生效", "Always on"))}
      preview={(r) => <Look text={r.plan?.text} />}
      selectFirst={searchText() !== ""}
      placeholder={say("找方案、域名或地址", "Find a set, domain or address")}
      empty={say("没有找到", "Nothing found")}
      actions={(r) =>
        r.plan
          ? [
              { title: r.plan.on ? say("关掉", "Turn off") : say("打开", "Turn on"), run: () => flip(r) },
              { title: say("改", "Edit"), shortcut: "mod+e", run: () => openCommand("edit", { id: r.id }) },
              { title: say("删除", "Delete"), shortcut: "mod+backspace", run: async () => { if ((await ask(say(`删除“${r.plan!.name}”？`, `Delete “${r.plan!.name}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) === 0) await apply(plans().filter((p) => p.id !== r.id)); } },
            ]
          : [{ title: say("改", "Edit"), run: () => openCommand("edit", { id: "base" }) }]
      }
      always={[{ title: say("新建方案", "New set"), shortcut: "mod+n", run: () => openCommand("edit") }, { title: say("恢复备份", "Restore a backup"), run: () => openCommand("backups") }]}
    />
  );
}
function Look(props: { text?: string }) {
  const file = resource(async () => props.text ?? (await read()).base);
  return <View style={{ padding: 16 }}><Text style={{ fontFamily: "Menlo", fontSize: 12, lineHeight: 18, color: colors().text }}>{file.error() ? String(file.error()) : (file() ?? "").slice(0, 4000)}</Text></View>;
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
  let round = 0;
  effect(() => {
    const now = text();
    const mine = ++round;
    if (now === null) return;
    setTimeout(() => mine === round && void program.json<number[]>("hosts", ["wrong"], { input: now }).then((lines) => mine === round && bad.set(lines)), 250);
  });
  const store = async () => {
    if (base) await apply(plans(), text()!);
    else {
      const next = { id: old?.id ?? String(Date.now()), name: name().trim() || say("没写名字", "Untitled"), text: text()!, on: old?.on ?? true };
      await apply(old ? plans().map((p) => (p.id === old.id ? next : p)) : [...plans(), next]);
    }
    await openCommand("list");
  };
  effect(() =>
    setChrome({
      search: false, title: base ? say("系统原来的 Hosts", "Original hosts file") : old?.name ?? say("新方案", "New set"), unsaved: text() !== null && text() !== first() && !!old,
      status: problem() || (bad().length ? say(`第 ${bad().slice(0, 5).join("、")} 行写得不对`, `Check line ${bad().slice(0, 5).join(", ")}`) : say("要输一次管理员密码", "Asks for an admin password")),
      actions: text() === null || bad().length ? [] : [{ title: old && !old.on ? say("存好", "Save") : say("存好并生效", "Save and apply"), shortcut: "mod+s", run: store }],
    }),
  );
  return (
    <Form>
      <If when={!base}><TextField testID="name" label={say("名字", "Name")} value={name()} onChange={(v) => name.set(v)} /></If>
      <If when={text() !== null}><TextField testID="text" label={say("一行一条：地址，空格，域名", "One per line: address, space, domain")} value={text()!} onChange={(v) => text.set(v)} lines={16} autoFocus /></If>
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
      status={say("留 15 天", "Kept for 15 days")}
      empty={all.error() ? String(all.error()) : say("还没有备份。每次改之前会自动备份一份", "No backups yet. One is made before every change")}
      actions={(b) => [{
        title: say("恢复成这一份", "Restore this one"),
        async run() {
          await program.json("hosts", ["restore", b], { seconds: 300 });
          // 备份里开着哪些方案，跟着写回去的文件走
          const now = (await read()).all;
          await plans.set(plans().map((p) => ({ ...p, on: now.includes(p.text.trim()) && now.includes(`# ${p.name}\n`) })));
          toast(say("恢复好了", "Restored"));
        },
      }]}
    />
  );
}
tool({ list: { view: () => <All /> }, edit: { view: (input) => <Edit id={input.id} /> }, backups: { view: () => <Backups /> } });
