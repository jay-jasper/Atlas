import { addAddress, ask, Button, Choices, colors, Field, Form, List, menuBar, notify, openCommand, openLink, say, schedule, searchText, setChrome, setting, TextField, toast, tool, widget } from "atlas-sdk";
import { effect, signal, Text, untracked } from "nsh";
import { saved } from "../shared/saved";
import { barNow, words } from "./bar";
import { Glance } from "./Glance";
import { type Account, readAll, type Row } from "./source";

const accounts = saved<Account[]>("accounts", []);
/** 每个账号上次读到的；这次读不到就留着旧的。 */
const rows = saved<Record<string, Row[]>>("rows", {});
const hidden = saved<string[]>("hidden", []);
const problems = signal<Record<string, string>>({});
const loading = signal(false);
const hostOf = (a: Account) => (a.base ? a.base.replace(/^https?:\/\//, "") : a.kind === "github" ? "GitHub" : "GitLab");
/** 有新消息的旧提醒会再出现，所以连时间一起记。 */
const mark = (r: Row) => `${r.id} ${r.at}`;
const showing = () => accounts().flatMap((a) => rows()[a.id] ?? []).filter((r) => !hidden().includes(mark(r))).sort((a, b) => b.at.localeCompare(a.at));
const open = (link: string) => openLink(link);
/** 没读到的账号为什么没读到，前面写是哪个。 */
const wrong = () => Object.entries(problems()).map(([id, why]) => { const one = accounts().find((a) => a.id === id); return one ? say(`${hostOf(one)}：${why}`, `${hostOf(one)}: ${why}`) : why; });
/** 这次启动以后问过了。没问过不画：图标上还留着上次的。 */
let checked = false;
function paint(): void {
  if (!checked || !menuBar.on()) return;
  const failed = Object.keys(problems());
  void menuBar.set(barNow(failed.includes("all") ? [] : showing().filter((r) => !failed.some((id) => r.id.startsWith(`${id} `))), wrong(), accounts().length));
}
async function load(): Promise<void> {
  await Promise.all([accounts.ready, rows.ready, hidden.ready]);
  if (loading()) return;
  checked = true;
  if (!accounts().length) return show();
  loading.set(true);
  try {
    const before = new Set(showing().map((r) => r.id));
    /** 以前读过的账号。刚加上的，不把积了很久的一起弹出来。 */
    const known = new Set(accounts().filter((a) => rows()[a.id]).map((a) => a.id));
    const got = await readAll(accounts());
    problems.set(Object.fromEntries(got.filter((g) => g.failed).map((g) => [g.id, g.failed!])));
    await rows.set({ ...rows(), ...Object.fromEntries(got.filter((g) => g.rows).map((g) => [g.id, g.rows!])) });
    await hidden.set(hidden().slice(-500));
    const old = new Set([...known].flatMap((id) => rows()[id] ?? []));
    const fresh = showing().filter((r) => old.has(r) && !before.has(r.id) && setting<boolean>(r.why) !== false);
    for (const r of fresh.slice(0, 3)) void notify({ id: r.id, title: say(`${words(r.why)}：${r.place}`, `${words(r.why)}: ${r.place}`), body: r.title, command: "go", input: { text: r.link } });
  } catch (error) { problems.set({ all: (error as Error).message }); }
  loading.set(false);
  show();
}
function show(): void {
  const all = showing();
  widget.set({ rows: all.slice(0, 5).map((r) => ({ id: r.link, title: r.title, note: words(r.why) })), note: all.length ? String(all.length) : "", empty: Object.values(problems())[0] ?? (accounts().length ? say("没有需要处理的", "Nothing needs you") : say("请先添加 GitHub 或 GitLab 账号", "Add a GitHub or GitLab account first")) });
  paint();
}
function All() {
  void load();
  return (
    <List
      items={showing().filter((r) => `${r.title} ${r.place} ${words(r.why)}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={loading() && !showing().length}
      id={(r) => r.id}
      title={(r) => r.title}
      detail={(r) => `${words(r.why)}  ${r.place}`}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索标题或仓库", "Search titles and repositories")}
      status={wrong()[0] ?? (loading() ? say("正在检查", "Checking") : "")}
      empty={accounts().length ? say("没有需要处理的", "Nothing needs you") : say("还没有账号，按 ⌘N 添加", "No accounts yet. Press ⌘N to add one")}
      actions={(r) => [{ title: say("打开", "Open"), run: () => open(r.link) }, { title: say("标为已处理并隐藏", "Mark as done and hide"), shortcut: "mod+backspace", run: async () => { await hidden.set([...hidden(), mark(r)]); show(); } }]}
      always={[{ title: say("刷新", "Refresh"), shortcut: "mod+r", run: load }, { title: say("添加账号", "Add account"), shortcut: "mod+n", run: () => openCommand("account") }, ...accounts().map((a) => ({ title: say(`编辑 ${hostOf(a)} 账号`, `Edit ${hostOf(a)} account`), run: () => openCommand("account", { id: a.id }) }))]}
    />
  );
}
function Edit(props: { id?: string }) {
  const old = accounts().find((a) => a.id === props.id);
  const form = signal<Account>(old ?? { id: String(Date.now()), kind: "github", base: "", token: "" });
  const change = (next: Partial<Account>) => form.set({ ...form(), ...next });
  const store = async () => {
    const one = { ...form(), base: form().base.trim().replace(/\/+$/, ""), token: form().token.trim() };
    if (one.base && !/^https?:\/\/[^/\s]+/.test(one.base)) return toast(say("地址要以 https:// 开头", "The address must start with https://"), true);
    // 先真的问一次，不对就不存
    if (one.base && !(await addAddress(one.base))) return;
    const [got] = await readAll([one]);
    if (got?.failed) return toast(got.failed, true);
    await accounts.set(old ? accounts().map((a) => (a.id === old.id ? one : a)) : [...accounts(), one]);
    await openCommand("list");
  };
  const drop = async () => {
    if ((await ask(say("移除这个账号？", "Remove this account?"), [say("移除", "Remove"), say("取消", "Cancel")])) !== 0) return;
    const { [old!.id]: _, ...rest } = rows();
    await rows.set(rest);
    await accounts.set(accounts().filter((a) => a.id !== old!.id));
    await openCommand("list");
  };
  effect(() => setChrome({ search: false, title: old ? hostOf(old) : say("添加账号", "Add account"), actions: [...(form().token.trim() ? [{ title: say("检查并保存", "Check and save"), shortcut: "mod+s", run: store }] : []), ...(old ? [{ title: say("移除", "Remove"), run: drop }] : [])] }));
  const page = () => (form().kind === "github" ? `${form().base.trim() || "https://github.com"}/settings/tokens/new?scopes=repo&description=Atlas` : `${form().base.trim() || "https://gitlab.com"}/-/user_settings/personal_access_tokens?name=Atlas&scopes=read_api`);
  return (
    <Form>
      <Field label={say("服务", "Service")}><Choices label={say("服务", "Service")} value={form().kind} options={[{ value: "github", title: "GitHub" }, { value: "gitlab", title: "GitLab" }]} onChange={(kind) => change({ kind })} /></Field>
      <TextField testID="base" label={say("自建服务器的地址，使用官方服务时留空", "Your own server’s address. Leave empty to use the public service")} value={form().base} onChange={(base) => change({ base })} placeholder="https://git.example.com" />
      <TextField testID="token" secret label={say("访问令牌", "Access token")} value={form().token} onChange={(token) => change({ token })} />
      <Text style={{ fontSize: 12, lineHeight: 18, color: colors().sub }}>{form().kind === "github" ? say("只查看公开仓库时，无需勾选任何权限。也可以使用细粒度令牌，并授予“拉取请求”和“议题”的只读权限", "For public repositories no scope is needed. Fine-grained tokens work too, with read access to pull requests and issues") : say("只需勾选 read_api，它无法修改任何内容", "Select only read_api. It can’t change anything")}</Text>
      <Button title={say("在网页上新建令牌", "Create token on the web")} onPress={() => void open(page())} />
    </Form>
  );
}
widget.onPick((link) => open(link));
menuBar.panel(() => {
  void load();
  return <Glance rows={showing()} accounts={accounts().length} loading={loading()} wrong={wrong()} refresh={load} open={(row) => open(row.link)} />;
}, { width: 340 });
menuBar.onItem(() => load());
tool({ list: { view: () => <All /> }, account: { view: (input) => <Edit id={input.id} /> }, go: { run: (input) => (input.text ? open(input.text) : openCommand("list")) } }, () => {
  schedule.on("load", load);
  schedule.every("load", { minutes: 5 });
  effect(() => { if (menuBar.on()) untracked(paint); });
});
