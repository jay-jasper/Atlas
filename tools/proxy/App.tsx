import { ask, copyText, Form, List, openCommand, program, say, searchText, setChrome, TextField, toast, tool } from "atlas-sdk";
import { effect, signal, View } from "nsh";
import { saved } from "../shared/saved";

interface Plan {
  id: string;
  name: string;
  host: string;
  http: number;
  socks: number;
  pac: string;
  skip: string[];
}
interface One {
  on: boolean;
  host: string;
  port: number;
}
interface State {
  service: string;
  http: One;
  https: One;
  socks: One;
  pac: { on: boolean; url: string };
  skip: string[];
}
const SKIP = ["localhost", "127.0.0.1", "*.local", "169.254/16", "192.168.0.0/16", "10.0.0.0/8"];
const plans = saved<Plan[]>("plans", []);
const state = signal<State | null>(null);
const problem = signal("");
const using = (plan: Plan) => {
  const s = state();
  if (!s) return false;
  return plan.pac ? s.pac.on && s.pac.url === plan.pac : s.http.on === plan.http > 0 && s.socks.on === plan.socks > 0 && (!plan.http || (s.http.host === plan.host && s.http.port === plan.http)) && (!plan.socks || (s.socks.host === plan.host && s.socks.port === plan.socks));
};
const any = (s: State) => s.http.on || s.https.on || s.socks.on || s.pac.on;
const load = () => program.json<State>("proxy", ["state"], { seconds: 20 }).then((s) => (state.set(s), problem.set("")), (error: Error) => problem.set(error.message));
const where = (plan: Plan) => plan.pac || [plan.http ? `HTTP ${plan.host}:${plan.http}` : "", plan.socks ? `SOCKS ${plan.host}:${plan.socks}` : ""].filter(Boolean).join("  ");
async function off(): Promise<void> {
  state.set(await program.json<State>("proxy", ["off"], { seconds: 60 }));
  toast(say("代理关了，直接上网", "Proxy off. Connecting directly"));
}
async function on(plan: Plan): Promise<void> {
  // 代理没开着就切过去，等于断网
  if (!plan.pac && !(await program.json<boolean>("proxy", ["alive", plan.host, String(plan.http || plan.socks)], { seconds: 10 }))) {
    const go = await ask(say(`${plan.host}:${plan.http || plan.socks} 没有回应，代理软件可能没开。切过去会上不了网`, `${plan.host}:${plan.http || plan.socks} isn’t answering. The proxy app may be closed, and you would lose your connection`), [say("还是切过去", "Switch anyway"), say("改为直连", "Go direct"), say("取消", "Cancel")]);
    if (go === 1) return off();
    if (go !== 0) return;
  }
  state.set(await program.json<State>("proxy", ["on"], { input: JSON.stringify(plan), seconds: 120 }));
  await last.set(plan.id);
  toast(say(`${state()!.service} 现在走“${plan.name}”`, `${state()!.service} now uses “${plan.name}”`));
}
const last = saved("last", "");
async function toggle(): Promise<void> {
  await Promise.all([plans.ready, last.ready, load()]);
  if (problem()) throw new Error(problem());
  if (state() && any(state()!)) return off();
  const plan = plans().find((p) => p.id === last()) ?? plans()[0];
  if (!plan) return openCommand("edit");
  await on(plan);
}
const line = (plan: Plan) => [plan.http ? `export http_proxy=http://${plan.host}:${plan.http} https_proxy=http://${plan.host}:${plan.http}` : "", plan.socks ? `export all_proxy=socks5://${plan.host}:${plan.socks}` : ""].filter(Boolean).join("\n");
function All() {
  void load();
  type Row = { id: string; plan?: Plan };
  const rows = (): Row[] => [{ id: "direct" }, ...plans().map((plan) => ({ id: plan.id, plan }))];
  const title = (r: Row) => r.plan?.name ?? say("直连，不用代理", "Direct, no proxy");
  return (
    <List
      items={rows().filter((r) => `${title(r)} ${r.plan ? where(r.plan) : ""}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(r) => r.id}
      title={title}
      detail={(r) => (r.plan ? (using(r.plan) ? say("正在用", "In use") : where(r.plan)) : state() && !any(state()!) ? say("正在用", "In use") : "")}
      selectFirst={searchText() !== ""}
      placeholder={say("找代理", "Find a proxy")}
      status={problem() || (state() ? say(`网络：${state()!.service}`, `Network: ${state()!.service}`) : "")}
      empty={say("没有找到", "Nothing found")}
      actions={(r) =>
        r.plan
          ? [
              { title: say("用它", "Use it"), run: () => on(r.plan!) },
              { title: say("改", "Edit"), shortcut: "mod+e", run: () => openCommand("edit", { id: r.id }) },
              ...(line(r.plan) ? [{ title: say("复制终端里用的命令", "Copy the Terminal command"), run: () => copyText(line(r.plan!)) }] : []),
              { title: say("删除", "Delete"), shortcut: "mod+backspace", run: async () => { if ((await ask(say(`删除“${r.plan!.name}”？`, `Delete “${r.plan!.name}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) === 0) await plans.set(plans().filter((p) => p.id !== r.id)); } },
            ]
          : [{ title: say("改为直连", "Go direct"), run: off }]
      }
      always={[{ title: say("新加一个", "Add a proxy"), shortcut: "mod+n", run: () => openCommand("edit") }]}
    />
  );
}
function Edit(props: { id?: string }) {
  const old = plans().find((p) => p.id === props.id);
  const form = signal({ name: old?.name ?? "", host: old?.host ?? "127.0.0.1", http: old?.http ? String(old.http) : "", socks: old?.socks ? String(old.socks) : "", pac: old?.pac ?? "", skip: (old?.skip ?? SKIP).join(", ") });
  const change = (next: Partial<ReturnType<typeof form>>) => form.set({ ...form(), ...next });
  const port = (s: string) => (/^\d{1,5}$/.test(s.trim()) && Number(s) > 0 && Number(s) < 65536 ? Number(s) : 0);
  const wrong = () => {
    const f = form();
    if (f.pac.trim()) return /^(https?|file):\/\/\S+$/.test(f.pac.trim()) ? "" : say("PAC 要写成网址", "The PAC must be an address");
    if ((f.http.trim() && !port(f.http)) || (f.socks.trim() && !port(f.socks))) return say("端口是 1 到 65535 的数字", "Ports are numbers from 1 to 65535");
    return !f.host.trim() || !(port(f.http) || port(f.socks)) ? say("至少填一个端口，或者填 PAC", "Add at least one port, or a PAC address") : "";
  };
  const store = async () => {
    const f = form();
    const plan: Plan = { id: old?.id ?? String(Date.now()), name: f.name.trim() || f.pac.trim() || `${f.host.trim()}:${f.http || f.socks}`, host: f.host.trim(), http: port(f.http), socks: port(f.socks), pac: f.pac.trim(), skip: f.skip.split(/[\s,，]+/).filter(Boolean) };
    await plans.set(old ? plans().map((p) => (p.id === old.id ? plan : p)) : [...plans(), plan]);
    await openCommand("list");
  };
  effect(() => setChrome({ search: false, title: old?.name ?? say("新的代理", "New proxy"), status: wrong(), actions: wrong() ? [] : [{ title: say("存好", "Save"), shortcut: "mod+s", run: store }] }));
  return (
    <Form>
      <TextField testID="name" label={say("名字", "Name")} value={form().name} onChange={(name) => change({ name })} autoFocus />
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={{ flex: 2 }}><TextField testID="host" label={say("地址", "Address")} value={form().host} onChange={(host) => change({ host })} /></View>
        <View style={{ flex: 1 }}><TextField testID="http" label={say("HTTP 端口", "HTTP port")} value={form().http} onChange={(http) => change({ http })} placeholder="7890" /></View>
        <View style={{ flex: 1 }}><TextField testID="socks" label={say("SOCKS 端口", "SOCKS port")} value={form().socks} onChange={(socks) => change({ socks })} /></View>
      </View>
      <TextField testID="pac" label={say("或者用 PAC 网址，填了就不用上面的", "Or a PAC address, used instead of the above")} value={form().pac} onChange={(pac) => change({ pac })} />
      <TextField testID="skip" label={say("这些不走代理", "Bypass for")} value={form().skip} onChange={(skip) => change({ skip })} lines={3} />
    </Form>
  );
}
tool({ toggle: { run: toggle }, list: { view: () => <All /> }, edit: { view: (input) => <Edit id={input.id} /> } });
