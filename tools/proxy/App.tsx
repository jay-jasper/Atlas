import { ask, copyText, Form, List, menuBar, openCommand, probe, type Proxy, say, searchText, setChrome, system, TextField, toast, tool } from "atlas-sdk";
import { effect, platform, signal, View } from "nsh";
import { saved } from "../shared/saved";
import { addressOf, anyOn as any, barNow, menuOf } from "./bar";

interface Plan {
  id: string;
  name: string;
  host: string;
  http: number;
  socks: number;
  pac: string;
  skip: string[];
}
const SKIP = ["localhost", "127.0.0.1", "*.local", "169.254/16", "192.168.0.0/16", "10.0.0.0/8"];
const plans = saved<Plan[]>("plans", []);
const state = signal<Proxy | null>(null);
const problem = signal("");
/** 什么时候读到的。 */
const read = signal(0);
function know(now: Proxy): void {
  read.set(Date.now());
  problem.set("");
  state.set(now);
}
const using = (plan: Plan) => {
  const s = state();
  if (!s) return false;
  return plan.pac ? s.pac.on && s.pac.url === plan.pac : s.http.on === plan.http > 0 && s.socks.on === plan.socks > 0 && (!plan.http || (s.http.host === plan.host && s.http.port === plan.http)) && (!plan.socks || (s.socks.host === plan.host && s.socks.port === plan.socks));
};
const load = () => system.proxy().then(know, (error: Error) => problem.set(error.message));
const where = (plan: Plan) => plan.pac || [plan.http ? `HTTP ${plan.host}:${plan.http}` : "", plan.socks ? `SOCKS ${plan.host}:${plan.socks}` : ""].filter(Boolean).join("  ");
async function off(): Promise<void> {
  know(await system.setProxy({}));
  toast(say("代理已关闭，现在直接连接", "Proxy off. Connecting directly."));
}
async function on(plan: Plan): Promise<void> {
  // 代理没开着就切过去，等于断网
  if (!plan.pac && !(await probe(plan.host, plan.http || plan.socks))) {
    const go = await ask(say(`${plan.host}:${plan.http || plan.socks} 没有响应，代理软件可能没有运行。切换后可能无法上网。`, `${plan.host}:${plan.http || plan.socks} isn’t responding. The proxy app may not be running, and you could lose your connection.`), [say("仍然切换", "Switch anyway"), say("改为直连", "Connect directly"), say("取消", "Cancel")]);
    if (go === 1) return off();
    if (go !== 0) return;
  }
  know(await system.setProxy(plan));
  await last.set(plan.id);
  toast(say(`${state()!.service} 现在使用“${plan.name}”`, `${state()!.service} now uses “${plan.name}”`));
}
const last = saved("last", "");
/** 正在换时又点，等这一次做完，不会来回改两遍。 */
let going: Promise<void> | undefined;
const once = (run: () => Promise<void>) => (going ??= run().finally(() => { going = undefined; }));
async function toggle(): Promise<void> {
  await Promise.all([plans.ready, last.ready, load()]);
  if (problem()) throw new Error(problem());
  if (state() && any(state()!)) return off();
  const plan = plans().find((p) => p.id === last()) ?? plans()[0];
  if (!plan) return openCommand("edit");
  await on(plan);
}
/** Mac 上给 zsh、bash 用，Windows 上给 PowerShell 用。 */
const set = (name: string, value: string) => (platform.os === "windows" ? `$env:${name}="${value}"` : `export ${name}=${value}`);
const line = (plan: Plan) => [...(plan.http ? ["http_proxy", "https_proxy"].map((name) => set(name, `http://${plan.host}:${plan.http}`)) : []), ...(plan.socks ? [set("all_proxy", `socks5://${plan.host}:${plan.socks}`)] : [])].join("\n");
function All() {
  void load();
  type Row = { id: string; plan?: Plan };
  const rows = (): Row[] => [{ id: "direct" }, ...plans().map((plan) => ({ id: plan.id, plan }))];
  const title = (r: Row) => r.plan?.name ?? say("直连，不使用代理", "Direct connection, no proxy");
  return (
    <List
      items={rows().filter((r) => `${title(r)} ${r.plan ? where(r.plan) : ""}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(r) => r.id}
      title={title}
      detail={(r) => (r.plan ? (using(r.plan) ? say("使用中", "In use") : where(r.plan)) : state() && !any(state()!) ? say("使用中", "In use") : "")}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索代理", "Search proxies")}
      status={problem() || (state() ? say(`网络：${state()!.service}`, `Network: ${state()!.service}`) : "")}
      empty={say("未找到代理", "No proxies found")}
      actions={(r) =>
        r.plan
          ? [
              { title: say("使用此代理", "Use this proxy"), run: () => on(r.plan!) },
              { title: say("编辑…", "Edit…"), shortcut: "mod+e", run: () => openCommand("edit", { id: r.id }) },
              ...(line(r.plan) ? [{ title: say("复制终端命令", "Copy the Terminal command"), run: () => copyText(line(r.plan!)) }] : []),
              { title: say("删除", "Delete"), shortcut: "mod+backspace", run: async () => { if ((await ask(say(`删除“${r.plan!.name}”？`, `Delete “${r.plan!.name}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) === 0) await plans.set(plans().filter((p) => p.id !== r.id)); } },
            ]
          : [{ title: say("改为直连", "Connect directly"), run: off }]
      }
      always={[{ title: say("添加代理…", "Add a proxy…"), shortcut: "mod+n", run: () => openCommand("edit") }]}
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
    if (f.pac.trim()) return /^(https?|file):\/\/\S+$/.test(f.pac.trim()) ? "" : say("PAC 必须是网址", "The PAC must be a web address");
    if ((f.http.trim() && !port(f.http)) || (f.socks.trim() && !port(f.socks))) return say("端口必须是 1 到 65535 之间的数字", "Ports must be numbers from 1 to 65535");
    return !f.host.trim() || !(port(f.http) || port(f.socks)) ? say("请至少填写一个端口，或填写 PAC 网址", "Enter at least one port, or a PAC address") : "";
  };
  const store = async () => {
    const f = form();
    const plan: Plan = { id: old?.id ?? String(Date.now()), name: f.name.trim() || f.pac.trim() || `${f.host.trim()}:${f.http || f.socks}`, host: f.host.trim(), http: port(f.http), socks: port(f.socks), pac: f.pac.trim(), skip: f.skip.split(/[\s,，]+/).filter(Boolean) };
    await plans.set(old ? plans().map((p) => (p.id === old.id ? plan : p)) : [...plans(), plan]);
    await openCommand("list");
  };
  effect(() => setChrome({ search: false, title: old?.name ?? say("新代理", "New proxy"), status: wrong(), actions: wrong() ? [] : [{ title: say("保存", "Save"), shortcut: "mod+s", run: store }] }));
  return (
    <Form>
      <TextField testID="name" label={say("名称", "Name")} value={form().name} onChange={(name) => change({ name })} autoFocus />
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={{ flex: 2 }}><TextField testID="host" label={say("地址", "Address")} value={form().host} onChange={(host) => change({ host })} /></View>
        <View style={{ flex: 1 }}><TextField testID="http" label={say("HTTP 端口", "HTTP port")} value={form().http} onChange={(http) => change({ http })} placeholder="7890" /></View>
        <View style={{ flex: 1 }}><TextField testID="socks" label={say("SOCKS 端口", "SOCKS port")} value={form().socks} onChange={(socks) => change({ socks })} /></View>
      </View>
      <TextField testID="pac" label={say("PAC 网址（填写后不使用上面的地址和端口）", "PAC address (used instead of the address and ports above)")} value={form().pac} onChange={(pac) => change({ pac })} />
      <TextField testID="skip" label={say("不使用代理的地址", "Bypass the proxy for")} value={form().skip} onChange={(skip) => change({ skip })} lines={3} />
    </Form>
  );
}
menuBar.onItem((id) => once(async () => {
  if (id === "direct") return off();
  await plans.ready;
  const plan = plans().find((one) => `use ${one.id}` === id);
  if (plan) await on(plan);
}));
tool({ toggle: { run: () => once(toggle) }, list: { view: () => <All /> }, edit: { view: (input) => <Edit id={input.id} /> } }, () => {
  effect(() => {
    if (!menuBar.on()) return;
    const now = state();
    menuBar.set(barNow(now && { on: any(now), name: plans().find(using)?.name, address: addressOf(now), at: read() }, problem()));
  });
  void plans.ready.then(() => effect(() => { if (menuBar.on()) menuBar.menu(menuOf(plans().map((one) => ({ id: one.id, name: one.name, on: using(one) })), state() !== null && !any(state()!))); }));
});
