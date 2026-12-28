import { beforeLeaving, Button, Choices, colors, Field, Form, List, openCommand, program, say, searchText, setChrome, TextField, toast, tool } from "atlas-sdk";
import { effect, resource, signal, Text, View } from "nsh";
import { appName, apps } from "../shared/apps";

interface Rule {
  /** 域名，`*.a.com` 含子域名。 */
  match?: string;
  /** 从哪个应用点的。 */
  from?: string;
  to: string;
  profile?: string;
}
interface Browser {
  id: string;
  name: string;
  icon: string;
  profiles: { folder: string; name: string }[];
}
interface State {
  on: boolean;
  rules: { rules: Rule[]; fallback: string; profile?: string; key: string };
  browsers: Browser[];
}
const round = signal(0);
const state = resource(async () => (round(), program.json<State>("browser", ["state"])));
const again = () => round.update((n) => n + 1);
const save = async (rules: State["rules"]) => { await program.json("browser", ["save"], { input: JSON.stringify(rules) }); again(); };
/** 浏览器和它的用户配置，合成一个值好放进选单。 */
const joined = (id: string, profile?: string) => (profile ? `${id}\n${profile}` : id);
const targets = () => (state()?.browsers ?? []).flatMap((b) => (b.profiles.length ? b.profiles.map((p) => ({ value: joined(b.id, p.folder), title: `${b.name}  ${p.name}` })) : [{ value: b.id, title: b.name }]));
const nameOf = (id: string, profile?: string) => targets().find((t) => t.value === joined(id, profile))?.title ?? targets().find((t) => t.value.split("\n")[0] === id)?.title ?? say("已经卸载的浏览器", "A browser that’s gone");
const split = (value: string) => { const [id, profile] = value.split("\n"); return { to: id!, profile }; };
async function turn(on: boolean): Promise<void> {
  await program.json("browser", [on ? "on" : "off"], { seconds: 120 });
  again();
  toast(on ? say("以后点的链接会按规则打开", "Links now open by your rules") : say("换回原来的浏览器了", "Your previous browser is back"));
}
function All() {
  again();
  const rows = () => (state()?.rules.rules ?? []).map((rule, n) => ({ ...rule, n }));
  const move = async (n: number, by: number) => { const all = [...state()!.rules.rules]; const [one] = all.splice(n, 1); all.splice(Math.max(0, n + by), 0, one!); await save({ ...state()!.rules, rules: all }); };
  return (
    <List
      items={rows().filter((r) => `${r.match ?? ""} ${r.from ?? ""} ${nameOf(r.to, r.profile)}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={state.loading() && !state()}
      id={(r) => String(r.n)}
      title={(r) => [r.match, r.from && say(`从 ${appName("browser", r.from)} 点的`, `Clicked in ${appName("browser", r.from)}`)].filter(Boolean).join("  ")}
      detail={(r) => nameOf(r.to, r.profile)}
      selectFirst={searchText() !== ""}
      placeholder={say("找规则", "Find a rule")}
      header={
        <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 8 }}>
          <Text style={{ fontSize: 13, lineHeight: 19, color: colors().text }}>{!state() ? "" : state()!.on ? say(`正在分流。没有规则的用 ${nameOf(state()!.rules.fallback, state()!.rules.profile)}`, `Routing links. Without a rule they open in ${nameOf(state()!.rules.fallback, state()!.rules.profile)}`) : say("还没开始。开始时系统会问要不要换默认浏览器，选“使用”。Atlas 没开着也有效", "Not on yet. macOS will ask to change your default browser; choose “Use”. It keeps working when Atlas is closed")}</Text>
          <If when={state()}><Button title={state()!.on ? say("停止分流，换回原来的浏览器", "Stop and restore my browser") : say("开始分流", "Start routing links")} onPress={() => void turn(!state()!.on).catch((error: Error) => toast(error.message, true))} /></If>
        </View>
      }
      empty={state.error() ? (state.error() as Error).message : say("还没有规则。按 ⌘N 加一条，或者点链接时按住 Option 选", "No rules yet. Press ⌘N to add one, or hold Option while clicking a link")}
      actions={(r) => [
        { title: say("改", "Edit"), run: () => openCommand("rule", { id: String(r.n) }) },
        ...(r.n > 0 ? [{ title: say("往上挪，先看它", "Move up"), shortcut: "mod+up", run: () => move(r.n, -1) }] : []),
        ...(r.n < rows().length - 1 ? [{ title: say("往下挪", "Move down"), shortcut: "mod+down", run: () => move(r.n, 1) }] : []),
        { title: say("删除", "Delete"), shortcut: "mod+backspace", run: () => save({ ...state()!.rules, rules: state()!.rules.rules.filter((_, n) => n !== r.n) }) },
      ]}
      always={[{ title: say("加一条规则", "Add a rule"), shortcut: "mod+n", run: () => openCommand("rule") }, { title: say("没有规则时用哪个", "Default browser and key"), run: () => openCommand("setup") }]}
    />
  );
}
function Edit(props: { id?: string }) {
  const at = props.id === undefined ? -1 : Number(props.id);
  const rule = signal<Rule | null>(null);
  effect(() => { if (state() && !rule()) rule.set(state()!.rules.rules[at] ?? { match: "", from: "", to: targets()[0]?.value.split("\n")[0] ?? "", profile: targets()[0]?.value.split("\n")[1] }); });
  const change = (next: Partial<Rule>) => rule.set({ ...rule()!, ...next });
  const ok = () => !!(rule()?.match?.trim() || rule()?.from?.trim()) && !!rule()?.to;
  const store = async () => {
    const one: Rule = { ...rule()!, match: rule()!.match?.trim(), from: rule()!.from?.trim() };
    const all = state()!.rules.rules;
    await save({ ...state()!.rules, rules: at >= 0 ? all.map((r, n) => (n === at ? one : r)) : [one, ...all] });
    await openCommand("list");
  };
  effect(() => setChrome({ search: false, title: at >= 0 ? say("改规则", "Edit rule") : say("加一条规则", "Add a rule"), actions: ok() ? [{ title: say("存好", "Save"), shortcut: "mod+s", run: store }] : [] }));
  return (
    <If when={rule()}>
      <Form>
        <TextField testID="match" label={say("网址是", "Address")} note={say("例如 github.com；*.example.com 含子域名；example.com/docs* 只管那一部分。空着就是什么网址都行", "For example github.com. *.example.com includes subdomains, and example.com/docs* covers only that part. Leave empty for any address")} value={rule()!.match ?? ""} onChange={(match) => change({ match })} autoFocus />
        <Field label={say("从哪个应用点的", "Clicked in")}><Choices label={say("从哪个应用点的", "Clicked in")} value={rule()!.from ?? ""} options={[{ value: "", title: say("哪个都行", "Any app") }, ...apps("browser").map((a) => ({ value: a.id, title: a.name }))]} onChange={(from) => change({ from })} /></Field>
        <Field label={say("用它打开", "Open in")}><Choices label={say("用它打开", "Open in")} value={joined(rule()!.to, rule()!.profile)} options={targets()} onChange={(value) => change(split(value))} /></Field>
      </Form>
    </If>
  );
}
function Setup() {
  setChrome({ search: false, title: say("没有规则时用哪个", "Default browser and key") });
  return (
    <If when={state()}>
      <Form>
        <Field label={say("没有规则的链接", "Links without a rule")}><Choices label={say("没有规则的链接", "Links without a rule")} value={joined(state()!.rules.fallback, state()!.rules.profile)} options={targets()} onChange={(value) => { const { to, profile } = split(value); void save({ ...state()!.rules, fallback: to, profile }); }} /></Field>
        <Field label={say("点链接时按住它，自己选", "Hold while clicking to choose")} note={say("选的时候能勾“以后都用它”，就成了一条规则", "Tick “Always” while choosing to make a rule")}><Choices label={say("按住的键", "Key")} value={state()!.rules.key} options={[{ value: "option", title: "Option ⌥" }, { value: "shift", title: "Shift ⇧" }, { value: "control", title: "Control ⌃" }, { value: "", title: say("不用", "Off") }]} onChange={(key) => void save({ ...state()!.rules, key })} /></Field>
      </Form>
    </If>
  );
}
beforeLeaving(() => program.json("browser", ["off"], { seconds: 55 }));
tool({ list: { view: () => <All /> }, rule: { view: (input) => <Edit id={input.id || undefined} /> }, setup: { view: () => <Setup /> }, on: { run: () => turn(true) }, off: { run: () => turn(false) } });
