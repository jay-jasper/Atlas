import { ask, Button, Choices, colors, Field, Form, List, notify, openCommand, program, say, searchText, setChrome, setting, TextField, toast, tool, widget } from "atlas-sdk";
import { effect, signal, Text } from "nsh";
import { saved } from "../shared/saved";

type Why = "review" | "failed" | "mention";
interface Account {
  id: string;
  kind: "github" | "gitlab";
  /** 自建的地址；官方的空着。 */
  base: string;
  /** 跟着设置存在这个工具自己的加密数据库里。 */
  token: string;
}
interface Row {
  id: string;
  why: Why;
  title: string;
  place: string;
  link: string;
  at: string;
}
const accounts = saved<Account[]>("accounts", []);
/** 每个账号上次读到的；这次读不到就留着旧的。 */
const rows = saved<Record<string, Row[]>>("rows", {});
const hidden = saved<string[]>("hidden", []);
const problems = signal<Record<string, string>>({});
const loading = signal(false);
const words = (why: Why) => ({ review: say("等你评审", "Needs your review"), failed: say("构建挂了", "Build failed"), mention: say("提到你", "Mentions you") })[why];
const hostOf = (a: Account) => (a.base ? a.base.replace(/^https?:\/\//, "") : a.kind === "github" ? "GitHub" : "GitLab");
/** 有新消息的旧提醒会再出现，所以连时间一起记。 */
const mark = (r: Row) => `${r.id} ${r.at}`;
const showing = () => accounts().flatMap((a) => rows()[a.id] ?? []).filter((r) => !hidden().includes(mark(r))).sort((a, b) => b.at.localeCompare(a.at));
const open = (link: string) => program.run("codenotify", ["open", link]);
let first = true;
async function load(): Promise<void> {
  await Promise.all([accounts.ready, rows.ready, hidden.ready]);
  if (loading() || !accounts().length) return show();
  loading.set(true);
  try {
    const before = new Set(showing().map((r) => r.id));
    const got = await program.json<{ id: string; rows?: Row[]; failed?: string }[]>("codenotify", ["load"], { input: JSON.stringify(accounts()), seconds: 60 });
    problems.set(Object.fromEntries(got.filter((g) => g.failed).map((g) => [g.id, g.failed!])));
    await rows.set({ ...rows(), ...Object.fromEntries(got.filter((g) => g.rows).map((g) => [g.id, g.rows!])) });
    await hidden.set(hidden().slice(-500));
    const fresh = showing().filter((r) => !before.has(r.id) && setting<boolean>(r.why) !== false);
    // 刚装上时不把积了很久的一起弹出来
    if (!first || before.size) for (const r of fresh.slice(0, 3)) void notify({ id: r.id, title: `${words(r.why)}：${r.place}`, body: r.title, command: "go", input: { text: r.link } });
    first = false;
  } catch (error) { problems.set({ all: (error as Error).message }); }
  loading.set(false);
  show();
}
function show(): void {
  const all = showing();
  widget.set({ rows: all.slice(0, 5).map((r) => ({ id: r.link, title: r.title, note: words(r.why) })), note: all.length ? String(all.length) : "", empty: Object.values(problems())[0] ?? (accounts().length ? say("没有要你处理的", "Nothing needs you") : say("先加一个 GitHub 或 GitLab 账号", "Add a GitHub or GitLab account first")) });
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
      placeholder={say("找标题或仓库", "Find a title or repository")}
      status={Object.entries(problems()).map(([id, why]) => `${accounts().find((a) => a.id === id) ? `${hostOf(accounts().find((a) => a.id === id)!)}：` : ""}${why}`)[0] ?? (loading() ? say("正在查", "Checking") : "")}
      empty={accounts().length ? say("没有要你处理的", "Nothing needs you") : say("还没有账号。按 ⌘N 加一个", "No accounts yet. Press ⌘N to add one")}
      actions={(r) => [{ title: say("打开", "Open"), run: () => open(r.link) }, { title: say("处理过了，不再显示", "Done, hide it"), shortcut: "mod+backspace", run: async () => { await hidden.set([...hidden(), mark(r)]); show(); } }]}
      always={[{ title: say("刷新", "Refresh"), shortcut: "mod+r", run: load }, { title: say("加一个账号", "Add an account"), shortcut: "mod+n", run: () => openCommand("account") }, ...accounts().map((a) => ({ title: say(`改 ${hostOf(a)} 的账号`, `Edit the ${hostOf(a)} account`), run: () => openCommand("account", { id: a.id }) }))]}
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
    const [got] = await program.json<{ failed?: string }[]>("codenotify", ["load"], { input: JSON.stringify([one]), seconds: 60 });
    if (got?.failed) return toast(got.failed, true);
    await accounts.set(old ? accounts().map((a) => (a.id === old.id ? one : a)) : [...accounts(), one]);
    await openCommand("list");
  };
  const drop = async () => {
    if ((await ask(say("删掉这个账号？", "Remove this account?"), [say("删掉", "Remove"), say("取消", "Cancel")])) !== 0) return;
    const { [old!.id]: _, ...rest } = rows();
    await rows.set(rest);
    await accounts.set(accounts().filter((a) => a.id !== old!.id));
    await openCommand("list");
  };
  effect(() => setChrome({ search: false, title: old ? hostOf(old) : say("加一个账号", "Add an account"), actions: [...(form().token.trim() ? [{ title: say("试一下并存好", "Check and save"), shortcut: "mod+s", run: store }] : []), ...(old ? [{ title: say("删掉", "Remove"), run: drop }] : [])] }));
  const page = () => (form().kind === "github" ? `${form().base.trim() || "https://github.com"}/settings/tokens/new?scopes=repo&description=Atlas` : `${form().base.trim() || "https://gitlab.com"}/-/user_settings/personal_access_tokens?name=Atlas&scopes=read_api`);
  return (
    <Form>
      <Field label={say("哪家", "Service")}><Choices label={say("哪家", "Service")} value={form().kind} options={[{ value: "github", title: "GitHub" }, { value: "gitlab", title: "GitLab" }]} onChange={(kind) => change({ kind })} /></Field>
      <TextField testID="base" label={say("自建的地址，用官方的就空着", "Address of your own server. Leave empty for the public one")} value={form().base} onChange={(base) => change({ base })} placeholder="https://git.example.com" />
      <TextField testID="token" secret label={say("访问令牌", "Access token")} value={form().token} onChange={(token) => change({ token })} />
      <Text style={{ fontSize: 12, lineHeight: 18, color: colors().sub }}>{form().kind === "github" ? say("只看公开仓库可以不勾任何权限。细粒度令牌也行，给“拉取请求”和“议题”的只读权限", "For public repositories no scope is needed. Fine-grained tokens work too, with read access to pull requests and issues") : say("只勾 read_api，它改不了任何东西", "Tick only read_api. It can’t change anything")}</Text>
      <Button title={say("去网页上新建令牌", "Create a token on the website")} onPress={() => void open(page())} />
    </Form>
  );
}
widget.onPick((link) => open(link));
tool({ list: { view: () => <All /> }, account: { view: (input) => <Edit id={input.id} /> }, go: { run: (input) => (input.text ? open(input.text) : openCommand("list")) } }, () => {
  void load();
  setInterval(() => void load(), 5 * 60_000);
});
