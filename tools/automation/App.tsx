import { ask, Button, Choices, colors, commands, Field, files, Form, List, notify, openCommand, type OtherCommand, program, type Running, say, searchText, setChrome, setProblem, TextField, toast, tool, tools } from "atlas-sdk";
import { effect, resource, signal, Text, untracked, View } from "nsh";
import { appName, apps } from "../shared/apps";
import { saved } from "../shared/saved";
import { cleanLinks, gives, lacks, type Rule, sayThen, sayWhen, TEMPLATES, type Then, THENS, type When, type With, WHENS } from "./rules";

interface Done { at: number; name: string; ok: boolean; text: string }
const rules = saved<Rule[]>("rules", []);
const log = saved<Done[]>("log", []);
const app = (id: string) => appName("automation", id);
const byId = (id?: string) => rules().find((rule) => rule.id === id);

// MARK: 做
let writing: Promise<unknown> = Promise.resolve();
const record = (name: string, ok: boolean, text: string) => (writing = writing.then(() => log.set([{ at: Date.now(), name, ok, text }, ...log()].slice(0, 300))));
/** 依次做，一步没成就停在那。返回每一步的话。 */
async function perform(rule: Rule, given: With, dry = false): Promise<string[]> {
  const said: string[] = [];
  for (const then of rule.then) {
    if (then.kind === "wait") {
      if (!dry) await new Promise((done) => setTimeout(done, (then.seconds ?? 5) * 1000));
      said.push(sayThen(then, app));
    } else if (then.kind === "notify") {
      const title = (then.text ?? "").replaceAll("{app}", given.name ?? "").replaceAll("{file}", given.file?.split("/").at(-1) ?? "").replaceAll("{text}", (given.text ?? "").slice(0, 100));
      if (!dry) await notify({ id: rule.id, title, body: rule.name });
      said.push(sayThen({ ...then, text: title }, app));
    } else if (then.kind === "tool") {
      if (dry) {
        if (!(await tools.list()).some((c) => c.id === then.command)) throw new Error(say(`“${then.title}”现在用不了，工具没装或者停用了`, `“${then.title}” isn’t available. Its tool is missing or off`));
      } else if (!(await tools.run(then.command!))) throw new Error(say(`“${then.title}”没能运行，工具没装或者停用了`, `“${then.title}” didn’t run. Its tool is missing or off`));
      said.push(sayThen(then, app));
    } else if (then.kind === "clean") {
      const text = cleanLinks(given.text ?? "");
      // 没有要去的就当没发生过
      if (text === given.text) return dry ? [say("里面没有追踪参数，不动", "No tracking found. Left as is")] : [];
      said.push(await program.json<string>("automation", ["act"], { input: JSON.stringify({ then: { kind: "copy", text }, with: {}, dry }) }));
    } else said.push(await program.json<string>("automation", ["act"], { input: JSON.stringify({ then, with: given, dry }), seconds: 600 }));
  }
  return said;
}
const often = new Map<string, number[]>();
async function fire(rule: Rule, given: With): Promise<void> {
  // 一分钟里十次以上，多半是自己触发自己
  const lately = [...(often.get(rule.id) ?? []).filter((at) => Date.now() - at < 60_000), Date.now()];
  often.set(rule.id, lately);
  if (lately.length > 10 && rule.when.kind !== "folder" && rule.when.kind !== "clipboard" || lately.length > 200) {
    await change({ ...rule, on: false });
    await record(rule.name, false, say("一分钟里跑了太多次，先停掉了", "Ran too many times in a minute, so it was turned off"));
    return void notify({ id: rule.id, title: say(`“${rule.name}”停掉了`, `“${rule.name}” was turned off`), body: say("一分钟里跑了太多次，可能是自己触发了自己", "It ran too often and may be triggering itself"), command: "list" });
  }
  try {
    const said = await perform(rule, given);
    if (said.length) await record(rule.name, true, said.join(say("；", "; ")));
  } catch (error) {
    await record(rule.name, false, (error as Error).message);
    void notify({ id: rule.id, title: say(`“${rule.name}”没做成`, `“${rule.name}” failed`), body: (error as Error).message, command: "log" });
  }
}

// MARK: 听
let helper: Promise<Running> | undefined;
async function tellHelper(): Promise<void> {
  const on = rules().filter((rule) => rule.on && !lacks(rule)).map(({ id, when }) => ({ id, when }));
  if (!on.length && !helper) return;
  helper ??= program.start<{ fire?: string; with?: With; problem?: string }>("automation", ["stay"], {
    message(m) {
      const rule = byId(m.fire);
      if (rule?.on) void fire(rule, m.with ?? {});
      if (m.problem) { setProblem(m.problem); void record(say("自动化", "Automations"), false, m.problem); }
    },
    end({ err }) { helper = undefined; if (err.trim()) setProblem(err.trim()); },
    keep: true,
  });
  await (await helper).send({ rules: on });
}
async function change(rule: Rule): Promise<void> {
  await rules.set(byId(rule.id) ? rules().map((r) => (r.id === rule.id ? rule : r)) : [...rules(), rule]);
  await tellHelper();
}
async function remove(rule: Rule): Promise<void> {
  if ((await ask(say(`删除“${rule.name}”？`, `Delete “${rule.name}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) !== 0) return;
  await rules.set(rules().filter((r) => r.id !== rule.id));
  await commands.delete(rule.id);
  await tellHelper();
}
/** 手动做一次。整理文件夹的，对里面现有的每个文件做。 */
async function now(rule: Rule, dry = false): Promise<string[]> {
  if (rule.when.kind !== "folder") return perform(rule, rule.when.kind === "clipboard" ? { text: dry ? "https://example.com/?id=1&utm_source=test" : "" } : gives(rule.when.kind) === "app" ? { app: rule.when.apps?.[0] ?? "", name: rule.when.apps?.[0] ? app(rule.when.apps[0]) : say("那个应用", "the app") } : {}, dry);
  const found = await program.json<string[]>("automation", ["files", rule.when.folder!, rule.when.match ?? ""]);
  if (!found.length) return [say("里面没有对得上的文件", "No matching files")];
  const said: string[] = [];
  for (const file of dry ? found.slice(0, 8) : found) said.push(...(await perform(rule, { file, name: file.split("/").at(-1) }, dry)));
  if (dry && found.length > 8) said.push(say(`另外 ${found.length - 8} 个也一样`, `And ${found.length - 8} more`));
  return said;
}
async function once(rule: Rule): Promise<void> {
  if (rule.when.kind === "folder" && (await ask(say(`对“${sayWhen(rule.when, app)}”里现有的文件都做一遍？`, "Do this to every matching file already there?"), [say("做", "Do it"), say("取消", "Cancel")])) !== 0) return;
  try {
    const said = await now(rule);
    await record(rule.name, true, said.join(say("；", "; ")) || say("没有要做的", "Nothing to do"));
    toast(said.length > 1 ? say(`做完了，共 ${said.length} 步`, `Done, ${said.length} steps`) : said[0] ?? say("没有要做的", "Nothing to do"));
  } catch (error) {
    await record(rule.name, false, (error as Error).message);
    throw error;
  }
}

// MARK: 改
function Edit(props: { id?: string; draft?: string }) {
  const old = byId(props.id);
  const blank: Rule = { id: `rule-${Date.now().toString(36)}`, name: "", on: true, when: { kind: "launch", apps: [] }, then: [] };
  const rule = signal<Rule>(props.draft ? { ...blank, ...JSON.parse(props.draft) } : old ?? blank);
  const shown = signal<{ ok: boolean; lines: string[] } | null>(null);
  const others = resource(() => tools.list().catch((): OtherCommand[] => []));
  const shortcuts = resource(() => program.json<string[]>("automation", ["shortcuts"], { seconds: 20 }).catch((): string[] => []));
  const set = (next: Partial<Rule>) => { rule.set({ ...rule(), ...next }); shown.set(null); };
  const when = (next: Partial<When>) => set({ when: { ...rule().when, ...next } });
  const then = (n: number, next: Partial<Then>) => set({ then: rule().then.map((one, i) => (i === n ? { ...one, ...next } : one)) });
  const choices = (label: string, value: string, options: { value: string; title: string }[], onChange: (v: string) => void) => <Choices label={label} value={value} options={options} onChange={onChange} />;
  const appOptions = () => [{ value: "", title: say("选一个", "Pick one") }, ...apps("automation").map((a) => ({ value: a.id, title: a.name }))];
  const save = async () => {
    const why = lacks(rule());
    if (why) throw new Error(why);
    const next = { ...rule(), name: rule().name.trim() || sayWhen(rule().when, app) };
    await change(next);
    // 也能在 Atlas 里直接搜到，手动做一次
    await commands.save({ id: next.id, title: next.name, icon: "assets/list.svg" });
    openCommand("list");
  };
  const test = async () => {
    const why = lacks(rule());
    if (why) return shown.set({ ok: false, lines: [why] });
    try { shown.set({ ok: true, lines: await now(rule(), true) }); } catch (error) { shown.set({ ok: false, lines: [(error as Error).message] }); }
  };
  effect(() => setChrome({
    search: false, title: old ? say("修改自动化", "Edit automation") : say("新建自动化", "New automation"), unsaved: JSON.stringify(rule()) !== JSON.stringify(old ?? blank),
    actions: [{ title: say("存好", "Save"), shortcut: "mod+enter", run: save }, { title: say("试跑，看会做什么", "Dry run"), shortcut: "mod+t", run: test }],
  }));
  const small = { fontSize: 12, lineHeight: 18, color: colors().sub } as const;
  const head = { fontSize: 16, fontWeight: 600, color: colors().text } as const;
  const w = () => rule().when;
  const minutes = (label: string, all: number[]) => choices(label, String(w().minutes ?? all[0]), all.map((n) => ({ value: String(n), title: n < 60 ? say(`${n} 分钟`, `${n} minutes`) : say(`${n / 60} 小时`, `${n / 60} h`) })), (v) => when({ minutes: Number(v) }));
  const which = () => {
    switch (w().kind) {
      case "time": return (
        <View style={{ gap: 12 }}>
          <TextField testID="at" label={say("几点", "Time")} value={w().at ?? ""} placeholder="09:00" onChange={(at) => when({ at })} />
          {choices(say("哪几天", "Days"), w().days ?? "all", [{ value: "all", title: say("每天", "Every day") }, { value: "work", title: say("工作日", "Weekdays") }, { value: "rest", title: say("周末", "Weekends") }], (days) => when({ days: days as When["days"] }))}
          <Text style={small}>{say("那时电脑睡着就跳过", "Skipped if the Mac is asleep then")}</Text>
        </View>
      );
      case "launch": case "quit": case "front": return choices(say("哪个应用", "Which app"), w().apps?.[0] ?? "", appOptions(), (id) => when({ apps: id ? [id] : [] }));
      case "unused": return (
        <View style={{ gap: 12 }}>
          {minutes(say("多久没用", "Unused for"), [15, 30, 60, 120, 240])}
          {choices(say("这些不算", "Except"), "", [{ value: "", title: say("加一个不算的应用", "Add an exception") }, ...apps("automation").filter((a) => !w().apps?.includes(a.id)).map((a) => ({ value: a.id, title: a.name }))], (id) => id && when({ apps: [...(w().apps ?? []), id] }))}
          <Each of={w().apps ?? []}>{(id) => <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}><Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{app(id())}</Text><Button title={say("去掉", "Remove")} onPress={() => when({ apps: w().apps!.filter((x) => x !== id()) })} /></View>}</Each>
          <Text style={small}>{say("正在出声、正在用麦克风的不算", "Apps playing sound or using the microphone don’t count")}</Text>
        </View>
      );
      case "display": return choices(say("接上还是拔掉", "Connect or disconnect"), w().on === false ? "off" : "on", [{ value: "on", title: say("接上", "Connects") }, { value: "off", title: say("拔掉", "Disconnects") }], (v) => when({ on: v === "on" }));
      case "power": return choices(say("插上还是拔掉", "Plugged in or out"), w().on === false ? "off" : "on", [{ value: "on", title: say("插上", "Plugged in") }, { value: "off", title: say("拔掉", "Unplugged") }], (v) => when({ on: v === "on" }));
      case "battery": return choices(say("低于", "Below"), String(w().percent ?? 20), [50, 30, 20, 10].map((n) => ({ value: String(n), title: `${n}%` })), (v) => when({ percent: Number(v) }));
      case "idle": return minutes(say("多久没人动", "Untouched for"), [5, 10, 20, 30, 60]);
      case "network": return (
        <View style={{ gap: 12 }}>
          <TextField testID="network" label={say("给它起个名字", "Name it")} value={w().networkName ?? ""} placeholder={say("家里", "Home")} onChange={(networkName) => when({ networkName })} />
          <Button title={w().network ? say("记好了，换成现在这个", "Saved. Use the current one instead") : say("就是现在这个", "Use this one")} onPress={() => void program.json<string>("automation", ["network"]).then((network) => (network ? when({ network }) : toast(say("现在没连网络", "Not connected to a network"), true)))} />
          <Text style={small}>{say("靠网络的指纹认，只存在这台电脑上，不用定位权限", "Recognized by a fingerprint kept on this Mac. No location access needed")}</Text>
        </View>
      );
      case "folder": return (
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}><Text style={{ flex: 1, fontSize: 13, color: colors().text, numberOfLines: 1 }}>{w().folder || say("还没选", "Not chosen")}</Text><Button title={say("选文件夹", "Choose folder")} onPress={() => void files.pick({ folders: true, files: false }).then(([folder]) => folder && when({ folder }))} /></View>
          <TextField testID="match" label={say("只要这些", "Only these")} value={w().match ?? ""} placeholder={say("例如 .zip, 发票。空着就是全部", ".zip, invoice. Empty means all")} onChange={(match) => when({ match })} />
        </View>
      );
      case "clipboard": return <TextField testID="match" label={say("里面有什么", "Containing")} value={w().match ?? ""} placeholder={say("空着就是全部", "Empty means any")} onChange={(match) => when({ match })} />;
      case "sound": return <TextField testID="device" label={say("名字里有什么", "Name contains")} value={w().device ?? ""} placeholder={say("例如 AirPods。空着就是全部", "AirPods. Empty means any")} onChange={(device) => when({ device })} />;
      default: return <View />;
    }
  };
  const what = (one: Then, n: number) => {
    switch (one.kind) {
      case "open": case "quit": case "hide": return choices(say("哪个应用", "Which app"), one.app ?? "", [...appOptions(), ...(gives(w().kind) === "app" ? [{ value: "{app}", title: say("触发它的那个", "The one that triggered it") }] : [])], (id) => then(n, { app: id }));
      case "tool": return choices(say("哪条命令", "Which command"), one.command ?? "", [{ value: "", title: say("选一条", "Pick one") }, ...(others() ?? []).map((c) => ({ value: c.id, title: `${c.tool}  ${c.title}` })), ...(one.command && !(others() ?? []).some((c) => c.id === one.command) ? [{ value: one.command, title: say(`${one.title}（现在没装）`, `${one.title} (not installed)`) }] : [])], (id) => then(n, { command: id, title: others()?.find((c) => c.id === id)?.title }));
      case "shortcut": return choices(say("哪个快捷指令", "Which shortcut"), one.text ?? "", [{ value: "", title: say("选一个", "Pick one") }, ...(shortcuts() ?? []).map((s) => ({ value: s, title: s }))], (text) => then(n, { text }));
      case "url": return <TextField testID={`text-${n}`} label={say("网址或路径", "Link or path")} value={one.text ?? ""} onChange={(text) => then(n, { text })} />;
      case "script": return <TextField testID={`text-${n}`} label={say("脚本", "Script")} lines={5} value={one.text ?? ""} note={say("用 zsh 跑。来的文件、应用、文字在 $ATLAS_FILE、$ATLAS_APP、$ATLAS_TEXT 里", "Runs in zsh. The file, app and text are in $ATLAS_FILE, $ATLAS_APP and $ATLAS_TEXT")} onChange={(text) => then(n, { text })} />;
      case "notify": return <TextField testID={`text-${n}`} label={say("说什么", "Message")} value={one.text ?? ""} note={gives(w().kind) ? say(`可以写 {${gives(w().kind)}}`, `You can write {${gives(w().kind)}}`) : undefined} onChange={(text) => then(n, { text })} />;
      case "wait": return choices(say("多久", "How long"), String(one.seconds ?? 5), [2, 5, 10, 30, 60, 300].map((s) => ({ value: String(s), title: s < 60 ? say(`${s} 秒`, `${s} s`) : say(`${s / 60} 分钟`, `${s / 60} min`) })), (v) => then(n, { seconds: Number(v) }));
      case "move": return <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}><Text style={{ flex: 1, fontSize: 13, color: colors().text, numberOfLines: 1 }}>{one.text || say("还没选", "Not chosen")}</Text><Button title={say("选文件夹", "Choose folder")} onPress={() => void files.pick({ folders: true, files: false }).then(([folder]) => folder && then(n, { text: folder }))} /></View>;
      default: return <View />;
    }
  };
  const swap = (n: number) => { const all = [...rule().then]; [all[n - 1], all[n]] = [all[n]!, all[n - 1]!]; set({ then: all }); };
  /** 只列和触发对得上的动作。 */
  const possible = () => THENS.filter((t) => !t.needs || t.needs === gives(w().kind));
  return (
    <Form>
      <TextField testID="name" label={say("名字", "Name")} value={rule().name} placeholder={sayWhen(rule().when, app)} onChange={(name) => set({ name })} />
      <View style={{ flexDirection: "row", gap: 28, alignItems: "flex-start" }}>
        <View style={{ flex: 1, gap: 12 }}>
          <Text style={head}>{say("当", "When")}</Text>
          {choices(say("当什么发生", "When what happens"), w().kind, WHENS, (kind) => set({ when: { kind: kind as When["kind"] } }))}
          <Each of={[w().kind]}>{() => untracked(() => <Fresh make={which} />)}</Each>
        </View>
        <View style={{ flex: 1, gap: 14 }}>
          <Text style={head}>{say("就", "Do")}</Text>
          <Each of={rule().then.map((_, n) => n)}>
            {(n) => (
              <View style={{ gap: 8 }}>
                <Field label={say(`第 ${n() + 1} 件`, `Step ${n() + 1}`)}>{choices(say(`第 ${n() + 1} 件`, `Step ${n() + 1}`), rule().then[n()]?.kind ?? "open", possible(), (kind) => set({ then: rule().then.map((one, i) => (i === n() ? { kind: kind as Then["kind"] } : one)) }))}</Field>
                <Fresh make={() => what(rule().then[n()]!, n())} />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <If when={n() > 0}><Button title={say("往前挪", "Move up")} onPress={() => swap(n())} /></If>
                  <Button title={say("去掉", "Remove")} onPress={() => set({ then: rule().then.filter((_, i) => i !== n()) })} />
                </View>
              </View>
            )}
          </Each>
          <Button title={say("加一件", "Add a step")} onPress={() => set({ then: [...rule().then, { kind: possible().at(-1)!.needs ? possible().at(-1)!.value : "open" }] })} />
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: 10 }}><Button title={say("试跑，看会做什么", "Dry run")} onPress={() => void test()} /><Button title={say("存好", "Save")} onPress={() => void save().catch((error: Error) => toast(error.message, true))} /></View>
      <If when={shown()}>
        {(one) => (
          <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
            <Text style={small}>{one().ok ? say("会这样做，现在什么都没动：", "This is what would happen. Nothing was changed:") : say("现在做不成：", "This can’t run yet:")}</Text>
            <Each of={one().lines}>{(line) => <Text style={{ fontSize: 13, lineHeight: 20, color: colors().text }}>{line()}</Text>}</Each>
          </View>
        )}
      </If>
    </Form>
  );
}
/** 里面读到的变了，就跟着变。 */
const Fresh = (props: { make: () => ReturnType<typeof View> }) => <View>{props.make()}</View>;

// MARK: 看
const found = <T,>(all: T[], text: (one: T) => string) => { const wanted = searchText().trim().toLowerCase(); return all.filter((one) => text(one).toLowerCase().includes(wanted)); };
const chain = (rule: Omit<Rule, "id" | "on">) => rule.then.map((then) => sayThen(then, app)).join(say("，再", ", then "));
function All() {
  return (
    <List
      items={found(rules(), (rule) => `${rule.name} ${sayWhen(rule.when, app)}`)}
      id={(rule) => rule.id}
      title={(rule) => rule.name}
      detail={(rule) => (rule.on ? say(`当${sayWhen(rule.when, app)}，就${chain(rule)}`, `${sayWhen(rule.when, app)}: ${chain(rule)}`) : say("没开", "Off"))}
      selectFirst={searchText() !== ""}
      placeholder={say("找自动化", "Find an automation")}
      empty={searchText() ? say("没有找到", "Nothing found") : say("还没有。先从现成的里挑一个", "None yet. Start from a template")}
      actions={(rule) => [
        { title: rule.on ? say("关掉", "Turn off") : say("打开", "Turn on"), run: () => change({ ...rule, on: !rule.on }) },
        { title: say("修改", "Edit"), shortcut: "mod+enter", run: () => openCommand("edit", { id: rule.id }) },
        { title: say("现在做一次", "Run now"), shortcut: "mod+r", run: () => once(rule) },
        { title: say("删除", "Delete"), run: () => remove(rule) },
      ]}
      always={[
        { title: say("新建", "New"), shortcut: "mod+n", run: () => openCommand("edit") },
        { title: say("从现成的里挑", "Start from a template"), shortcut: "mod+shift+n", run: () => openCommand("templates") },
        { title: say("看运行记录", "Show history"), shortcut: "mod+l", run: () => openCommand("log") },
      ]}
    />
  );
}
function Templates() {
  return (
    <List
      items={found(TEMPLATES, (one) => `${one.name} ${sayWhen(one.when, app)}`)}
      id={(one) => one.name}
      title={(one) => one.name}
      detail={(one) => say(`当${sayWhen(one.when, app)}，就${chain(one)}`, `${sayWhen(one.when, app)}: ${chain(one)}`)}
      selectFirst={searchText() !== ""}
      placeholder={say("挑一个现成的", "Pick a template")}
      empty={say("没有找到", "Nothing found")}
      actions={(one) => [{ title: say("用这个，先看看再存", "Use it and review"), run: () => openCommand("edit", { text: JSON.stringify(one) }) }]}
    />
  );
}
function Log() {
  return (
    <List
      items={found(log(), (one) => `${one.name} ${one.text}`)}
      id={(one) => `${one.at}${one.name}`}
      title={(one) => `${one.ok ? "" : say("没成：", "Failed: ")}${one.name}`}
      detail={(one) => `${one.text}  ${new Date(one.at).toLocaleString(say("zh-CN", "en-US"), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}`}
      selectFirst={false}
      placeholder={say("找记录", "Search history")}
      empty={say("还没有运行过", "Nothing has run yet")}
      actions={() => []}
      always={[{ title: say("清空记录", "Clear history"), run: () => log.set([]) }]}
    />
  );
}
const pauseAll = async () => {
  const any = rules().some((rule) => rule.on);
  await rules.set(rules().map((rule) => ({ ...rule, on: !any })));
  await tellHelper();
  toast(any ? say("自动化全部停了", "All automations off") : say("自动化全部开了", "All automations on"));
};
tool(
  { list: { view: () => <All /> }, edit: { view: (input) => <Edit id={input.id} draft={input.text} /> }, templates: { view: () => <Templates /> }, log: { view: () => <Log /> }, pause: { run: pauseAll } },
  () => void Promise.all([rules.ready, log.ready]).then(tellHelper),
  async (id) => {
    await rules.ready;
    const rule = byId(id);
    if (rule) await once(rule);
  },
);
