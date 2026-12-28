import { Button, Choices, colors, db, Field, Form, List, program, say, searchText, setChrome, toast, Toggle, tool } from "atlas-sdk";
import { Image, resource, signal, Text, View } from "nsh";
import { appName, apps } from "../shared/apps";
import { live } from "../shared/live";

type Message = { learn: string; source: string } | { fight: string[] } | { app: string; name: string; to: string; ok: boolean };
const DAY = 86_400_000;
const input = live<{ on: boolean; rules: Record<string, string>; last: Record<string, string>; remember: boolean; other: string; hint: boolean }, Message>(
  "inputsource", { on: true, rules: {}, last: {}, remember: true, other: "", hint: true },
  (m) => {
    if ("learn" in m) return void input.change({ last: { ...input.now().last, [m.learn]: m.source } });
    if ("fight" in m) return toast(m.fight.length ? say(`${m.fight.join("、")} 一直在把输入法换回去，先停 5 分钟`, `${m.fight.join(", ")} keeps changing the input source back. Pausing for 5 minutes`) : say("有别的程序一直在把输入法换回去，先停 5 分钟", "Another app keeps changing the input source back. Pausing for 5 minutes"), true);
    void db.run([
      { sql: "INSERT INTO switches (at, app, name, source, ok) VALUES (?, ?, ?, ?, ?)", params: [Date.now(), m.app, m.name, m.to, m.ok ? 1 : 0] },
      { sql: "DELETE FROM switches WHERE at < ?", params: [Date.now() - DAY] },
    ]);
  },
);

function Setup() {
  setChrome({ search: false, title: say("输入法自动切换", "Input source switcher") });
  const sources = resource(() => program.json<{ id: string; name: string }[]>("inputsource", ["sources"]));
  const adding = signal(false);
  const options = () => (sources() ?? []).map((s) => ({ value: s.id, title: s.name }));
  const rules = () => Object.keys(input.now().rules);
  const set = (app: string, source: string | null) => {
    const { [app]: _, ...rest } = input.now().rules;
    void input.change({ rules: source === null ? rest : { ...rest, [app]: source } });
  };
  return (
    <Form>
      <Toggle label={say("开着", "On")} value={input.now().on} onChange={(on) => input.change({ on })} />
      <Toggle label={say("记住每个应用上次用的", "Remember the last one used in each app")} value={input.now().remember} onChange={(remember) => input.change({ remember })} />
      <Toggle label={say("切换时在鼠标旁边提示", "Show a hint near the pointer when it changes")} value={input.now().hint} onChange={(hint) => input.change({ hint })} />
      <Field label={say("没有规则的应用用哪个", "For apps with no rule")}>
        <Choices label={say("没有规则的应用用哪个", "For apps with no rule")} value={input.now().other} options={[{ value: "", title: say("不管", "Leave alone") }, ...options()]} onChange={(other) => void input.change({ other })} />
      </Field>
      <Field label={say("固定用哪个", "Always use")}>
        <View style={{ gap: 6 }}>
          <Each of={rules()}>
            {(app) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 30 }}>
                <If when={apps("inputsource").find((a) => a.id === app())?.icon}>{(icon) => <Image src={icon()} style={{ width: 20, height: 20 }} />}</If>
                <Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{appName("inputsource", app())}</Text>
                <Choices label={appName("inputsource", app())} value={input.now().rules[app()] ?? ""} options={options()} onChange={(source) => set(app(), source)} />
                <Button title={say("去掉", "Remove")} onPress={() => set(app(), null)} />
              </View>
            )}
          </Each>
          <If when={adding()} else={<Button title={say("加一个应用", "Add an app")} onPress={() => adding.set(true)} />}>
            <Choices
              label={say("加一个应用", "Add an app")}
              value=""
              options={[{ value: "", title: say("选一个应用", "Choose an app") }, ...apps("inputsource").filter((a) => !rules().includes(a.id)).map((a) => ({ value: a.id, title: a.name }))]}
              onChange={(app) => {
                adding.set(false);
                if (app && sources()?.length) set(app, sources()![0]!.id);
              }}
            />
          </If>
        </View>
      </Field>
    </Form>
  );
}
function Log() {
  const rows = resource(() => db.query<{ at: number; name: string; source: string; ok: number }>("SELECT at, name, source, ok FROM switches ORDER BY at DESC LIMIT 500"));
  return (
    <List
      items={(rows() ?? []).filter((r) => `${r.name} ${r.source}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={rows() === undefined}
      id={(r) => String(r.at)}
      title={(r) => r.name}
      detail={(r) => `${r.ok ? r.source : say(`没换成 ${r.source}`, `couldn’t switch to ${r.source}`)}    ${new Date(r.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
      selectFirst={false}
      placeholder={say("找一次切换", "Find a switch")}
      empty={say("最近 24 小时没有切换过", "No switches in the last 24 hours")}
      actions={() => []}
    />
  );
}
tool({ setup: { view: () => <Setup /> }, log: { view: () => <Log /> } }, () => {
  void db.run([{ sql: "CREATE TABLE IF NOT EXISTS switches (at INTEGER PRIMARY KEY, app TEXT, name TEXT, source TEXT, ok INTEGER)" }]).then(() => input.start());
});
