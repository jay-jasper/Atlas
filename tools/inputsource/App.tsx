import { apps, Button, Choices, colors, db, Field, Form, input, type InputSource, List, overlay, type RunningApp, say, searchText, setChrome, toast, Toggle, tool } from "atlas-sdk";
import { Image, resource, signal, Text, View } from "nsh";
import { appList, appName } from "../shared/appList";
import { saved } from "../shared/saved";
import { type Options, referee, wanted } from "./follow";

const DAY = 86_400_000;
/** 换来换去时，还要提醒的那几个会抢输入法的应用。 */
const RIVALS = ["Input Source Pro", "KeyboardHolder", "LockIME", "Karabiner-Elements", "SwitchKey", "ShowyEdge", "Kawa"];
const FIRST: Options = { on: true, rules: {}, last: {}, remember: true, other: "", hint: true };
const state = saved<Options>("options", FIRST);
const options = (): Options => ({ ...FIRST, ...state() });
const who = referee();
let front: RunningApp | undefined;
let current = "";

const hint = (now: InputSource) => { if (options().hint) void overlay.hint(now.short, { size: 15 }).catch(() => {}); };
async function follow(app: RunningApp): Promise<void> {
  front = app;
  const id = wanted(options(), app.id);
  if (!id || who.resting(Date.now())) return;
  if (id !== current) who.changing(id, Date.now());
  const now = await input.use(id, { in: app.id });
  if (!now || now.ok && !now.changed) return;
  if (now.ok) hint(now);
  await db.run([
    { sql: "INSERT OR REPLACE INTO switches (at, app, name, source, ok) VALUES (?, ?, ?, ?, ?)", params: [Date.now(), app.id, app.name, now.name, now.ok ? 1 : 0] },
    { sql: "DELETE FROM switches WHERE at < ?", params: [Date.now() - DAY] },
  ]);
}
async function heard(now: InputSource): Promise<void> {
  // 刚开始听、能力程序重开时会先说一遍现在的，不算换
  const [was, again] = [current, now.id === current];
  current = now.id;
  if (!was || again) return;
  const by = who.heard(now.id, Date.now());
  if (by === "fight") {
    const names = (await apps.running({ all: true })).map((one) => one.name).filter((name) => RIVALS.includes(name));
    return toast(names.length ? say(`${names.join("、")} 一直在把输入法换回去，先停 5 分钟`, `${names.join(", ")} keeps changing the input source back. Pausing for 5 minutes`) : say("有别的程序一直在把输入法换回去，先停 5 分钟", "Another app keeps changing the input source back. Pausing for 5 minutes"), true);
  }
  if (by === "ours") return;
  // 用户自己换的，记住这个应用用哪个
  if (options().remember && front?.id && options().rules[front.id] === undefined) await change({ last: { ...options().last, [front.id]: now.id } });
  hint(now);
}
const failed = (error: unknown) => console.warn(String(error));
let stops: Promise<(() => void)[]> | undefined;
/** 关着就不听，不占着能力程序。 */
async function listen(): Promise<void> {
  if (options().on) {
    stops ??= Promise.all([
      apps.onChange(({ what, app }) => { if (what === "front") void follow(app).catch(failed); }),
      input.onSource((now) => void heard(now).catch(failed)),
    ]);
    await stops.catch((error: unknown) => { stops = undefined; throw error; });
  } else {
    const was = stops;
    stops = undefined;
    current = "";
    (await was)?.forEach((stop) => stop());
  }
}
async function change(next: Partial<Options>): Promise<void> {
  await state.set({ ...options(), ...next });
  if ("on" in next) await listen();
}

function Setup() {
  setChrome({ search: false, title: say("输入法自动切换", "Input source switcher") });
  const sources = resource(() => input.sources());
  const adding = signal(false);
  const choices = () => (sources() ?? []).map((s) => ({ value: s.id, title: s.name }));
  const rules = () => Object.keys(options().rules);
  const set = (app: string, source: string | null) => {
    const { [app]: _, ...rest } = options().rules;
    void change({ rules: source === null ? rest : { ...rest, [app]: source } });
  };
  return (
    <Form>
      <Toggle label={say("开着", "On")} value={options().on} onChange={(on) => change({ on })} />
      <Toggle label={say("记住每个应用上次用的", "Remember the last one used in each app")} value={options().remember} onChange={(remember) => change({ remember })} />
      <Toggle label={say("切换时在鼠标旁边提示", "Show a hint near the pointer when it changes")} value={options().hint} onChange={(hint) => change({ hint })} />
      <Field label={say("没有规则的应用用哪个", "For apps with no rule")}>
        <Choices label={say("没有规则的应用用哪个", "For apps with no rule")} value={options().other} options={[{ value: "", title: say("不管", "Leave alone") }, ...choices()]} onChange={(other) => void change({ other })} />
      </Field>
      <Field label={say("固定用哪个", "Always use")}>
        <View style={{ gap: 6 }}>
          <Each of={rules()}>
            {(app) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 30 }}>
                <If when={appList().find((a) => a.id === app())?.icon}>{(icon) => <Image src={icon()} style={{ width: 20, height: 20 }} />}</If>
                <Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{appName(app())}</Text>
                <Choices label={appName(app())} value={options().rules[app()] ?? ""} options={choices()} onChange={(source) => set(app(), source)} />
                <Button title={say("去掉", "Remove")} onPress={() => set(app(), null)} />
              </View>
            )}
          </Each>
          <If when={adding()} else={<Button title={say("加一个应用", "Add an app")} onPress={() => adding.set(true)} />}>
            <Choices
              label={say("加一个应用", "Add an app")}
              value=""
              options={[{ value: "", title: say("选一个应用", "Choose an app") }, ...appList().filter((a) => !rules().includes(a.id)).map((a) => ({ value: a.id, title: a.name }))]}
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
  void db.run([{ sql: "CREATE TABLE IF NOT EXISTS switches (at INTEGER PRIMARY KEY, app TEXT, name TEXT, source TEXT, ok INTEGER)" }]).then(() => state.ready).then(listen).catch(failed);
});
