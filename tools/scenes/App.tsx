import { ask, beforeLeaving, Button, Choices, colors, commands, Field, files, Form, List, openCommand, program, type Running, say, searchText, setChrome, setProblem, TextField, toast, Toggle, tool, widget } from "atlas-sdk";
import { effect, resource, signal, Text, View } from "nsh";
import { Slide } from "../shared/Controls";
import { appName, apps } from "../shared/apps";
import { saved } from "../shared/saved";

type Kind = "front" | "running" | "display" | "power" | "network" | "time";
interface Condition { kind: Kind; apps?: string[]; on?: boolean; network?: string; networkName?: string; from?: string; to?: string; days?: "all" | "work" | "rest" }
interface Scene {
  id: string;
  name: string;
  on: boolean;
  /** 有一条对上就行。 */
  any: boolean;
  conditions: Condition[];
  /** 要改成什么：开关是 `on`、`off`，音量是 0 到 100，墙纸是路径。 */
  set: Record<string, string>;
  open: string[];
  /** 离开时退出它打开的应用。 */
  close: boolean;
}
const scenes = saved<Scene[]>("scenes", []);
const manual = saved("manual", "");
const now = signal<{ id: string; why: string[]; manual: string }>({ id: "", why: [], manual: "" });
const app = (id: string) => appName("scenes", id);
const byId = (id?: string) => scenes().find((scene) => scene.id === id);
const joined = (all: string[]) => all.join(say("，而且", " and "));
/** 现在是哪个，为什么。 */
const state = () => {
  const one = byId(now().id);
  if (one) return say(`现在是“${one.name}”，因为${joined(now().why)}`, `“${one.name}” is on because ${joined(now().why)}`);
  return now().manual === "none" ? say("场景关掉了，都是原来的样子", "Scenes are off. Everything is as it was") : say("现在没有场景对得上", "No scene matches right now");
};
let helper: Promise<Running> | undefined;
let bye: (() => void) | undefined;
async function send(message: object): Promise<void> {
  if (!helper) {
    helper = program.start<{ now?: { id: string; why: string[]; manual: string }; did?: string[]; failed?: string[]; problem?: string; bye?: boolean }>("scenes", ["stay"], {
      message(m) {
        if (m.now) { now.set(m.now); show(); }
        if (m.failed?.length) toast(m.failed.join(say("；", "; ")), true);
        if (m.problem) toast(m.problem, true);
        if (m.bye) bye?.();
      },
      end({ err }) { helper = undefined; if (err.trim()) setProblem(err.trim()); },
      keep: true,
    });
    await (await helper).send({ scenes: scenes(), manual: manual() });
  }
  await (await helper).send(message);
}
const update = async (all: Scene[]) => { await scenes.set(all); await send({ scenes: all }); };
const choose = async (id: string) => { await manual.set(id); await send({ manual: id }); };
function show(): void {
  const one = byId(now().id);
  widget.set({ rows: one ? [{ id: "list", title: one.name, note: now().why.join(say("，", ", ")) }] : [], empty: say("没有场景", "No scene") });
}
async function remove(scene: Scene): Promise<void> {
  if ((await ask(say(`删除“${scene.name}”？`, `Delete “${scene.name}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) !== 0) return;
  if (manual() === scene.id) await choose("");
  await update(scenes().filter((s) => s.id !== scene.id));
  await commands.delete(scene.id);
}

const KINDS: { value: Kind; title: string }[] = [
  { value: "front", title: say("正在用某个应用", "An app is in front") }, { value: "running", title: say("某个应用开着", "An app is running") }, { value: "display", title: say("外接显示器", "External display") },
  { value: "network", title: say("在某个网络", "On a network") }, { value: "time", title: say("在某段时间", "Time of day") }, { value: "power", title: say("电源", "Power") },
];
const fine = (c: Condition) => ((c.kind === "front" || c.kind === "running") ? Boolean(c.apps?.length) : c.kind === "network" ? Boolean(c.network) : c.kind === "time" ? [c.from, c.to].every((t) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(t ?? "")) : true);
function Edit(props: { id?: string }) {
  const old = byId(props.id);
  const blank: Scene = { id: `scene-${Date.now().toString(36)}`, name: "", on: true, any: false, conditions: [], set: {}, open: [], close: false };
  const scene = signal<Scene>(old ?? blank);
  const keys = resource(() => program.json<{ id: string; name: string }[]>("scenes", ["keys"]));
  const set = (next: Partial<Scene>) => scene.set({ ...scene(), ...next });
  const condition = (n: number, next: Partial<Condition>) => set({ conditions: scene().conditions.map((c, i) => (i === n ? { ...c, ...next } : c)) });
  const put = (key: string, value: string) => { const { [key]: _, ...rest } = scene().set; set({ set: value ? { ...rest, [key]: value } : rest }); };
  const save = async () => {
    if (!scene().name.trim()) throw new Error(say("起个名字", "Give it a name"));
    if (!scene().conditions.every(fine)) throw new Error(say("有条件还没填完", "A condition isn’t complete"));
    const next = { ...scene(), name: scene().name.trim() };
    await update(old ? scenes().map((s) => (s.id === next.id ? next : s)) : [...scenes(), next]);
    await commands.save({ id: next.id, title: say(`场景：${next.name}`, `Scene: ${next.name}`), icon: "assets/list.svg" });
    openCommand("list");
  };
  effect(() => setChrome({ search: false, title: old ? say("修改场景", "Edit scene") : say("新建场景", "New scene"), unsaved: JSON.stringify(scene()) !== JSON.stringify(old ?? blank), actions: [{ title: say("存好", "Save"), shortcut: "mod+enter", run: save }] }));
  const head = { fontSize: 15, fontWeight: 600, color: colors().text } as const;
  const small = { fontSize: 12, lineHeight: 18, color: colors().sub } as const;
  const appOptions = (title: string) => [{ value: "", title }, ...apps("scenes").map((a) => ({ value: a.id, title: a.name }))];
  const yes = (label: string, c: Condition, n: number, on: string, off: string) => <Choices label={label} value={c.on === false ? "off" : "on"} options={[{ value: "on", title: on }, { value: "off", title: off }]} onChange={(v) => condition(n, { on: v === "on" })} />;
  const detail = (c: Condition, n: number) => {
    switch (c.kind) {
      case "front": case "running": return <Choices label={say("哪个应用", "Which app")} value={c.apps?.[0] ?? ""} options={appOptions(say("选一个", "Pick one"))} onChange={(id) => condition(n, { apps: id ? [id] : [] })} />;
      case "display": return yes(say("外接显示器", "External display"), c, n, say("接着", "Connected"), say("没接", "Not connected"));
      case "power": return yes(say("电源", "Power"), c, n, say("插着电", "Plugged in"), say("用电池", "On battery"));
      case "network": return (
        <View style={{ gap: 8 }}>
          <TextField testID={`net-${n}`} label={say("给它起个名字", "Name it")} value={c.networkName ?? ""} placeholder={say("家里", "Home")} onChange={(networkName) => condition(n, { networkName })} />
          <Button title={c.network ? say("记好了，换成现在这个", "Saved. Use the current one instead") : say("就是现在这个", "Use this one")} onPress={() => void program.json<string>("scenes", ["network"]).then((network) => (network ? condition(n, { network }) : toast(say("现在没连网络", "Not connected to a network"), true)))} />
        </View>
      );
      case "time": return (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }}><TextField testID={`from-${n}`} label={say("从", "From")} value={c.from ?? ""} placeholder="09:00" onChange={(from) => condition(n, { from })} /></View>
            <View style={{ flex: 1 }}><TextField testID={`to-${n}`} label={say("到", "To")} value={c.to ?? ""} placeholder="18:00" onChange={(to) => condition(n, { to })} /></View>
          </View>
          <Choices label={say("哪几天", "Days")} value={c.days ?? "all"} options={[{ value: "all", title: say("每天", "Every day") }, { value: "work", title: say("工作日", "Weekdays") }, { value: "rest", title: say("周末", "Weekends") }]} onChange={(days) => condition(n, { days })} />
        </View>
      );
    }
  };
  return (
    <Form>
      <TextField testID="name" label={say("名字", "Name")} value={scene().name} placeholder={say("工作", "Work")} onChange={(name) => set({ name })} />
      <Text style={head}>{say("什么时候用", "When")}</Text>
      <If when={scene().conditions.length > 1}><Choices label={say("几条都要对上吗", "Match")} value={scene().any ? "any" : "all"} options={[{ value: "all", title: say("全都对上", "All of these") }, { value: "any", title: say("有一条就行", "Any of these") }]} onChange={(v) => set({ any: v === "any" })} /></If>
      <Each of={scene().conditions.map((_, n) => n)}>
        {(n) => (
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
              <Choices label={say(`第 ${n() + 1} 条`, `Condition ${n() + 1}`)} value={scene().conditions[n()]!.kind} options={KINDS} onChange={(kind) => set({ conditions: scene().conditions.map((c, i) => (i === n() ? { kind } : c)) })} />
              <Button title={say("去掉", "Remove")} onPress={() => set({ conditions: scene().conditions.filter((_, i) => i !== n()) })} />
            </View>
            {detail(scene().conditions[n()]!, n())}
          </View>
        )}
      </Each>
      <Button title={say("加一条", "Add a condition")} onPress={() => set({ conditions: [...scene().conditions, { kind: "display" }] })} />
      <If when={!scene().conditions.length}><Text style={small}>{say("不加就只能手动换过去", "With none, you switch to it by hand")}</Text></If>

      <Text style={head}>{say("变成什么样", "What changes")}</Text>
      <Each of={keys() ?? []} key={(k) => k.id}>
        {(k) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{k().name}</Text>
            <Choices label={k().name} value={scene().set[k().id] ?? ""} options={[{ value: "", title: say("不管", "Leave") }, { value: "on", title: say("打开", "On") }, { value: "off", title: say("关掉", "Off") }]} onChange={(v) => put(k().id, v)} />
          </View>
        )}
      </Each>
      <Toggle label={say("改音量", "Set the volume")} value={scene().set.volume !== undefined} onChange={(on) => put("volume", on ? "30" : "")} />
      <If when={scene().set.volume}>{(v) => <Field label={`${v()}%`}><Slide value={Number(v()) / 100} step={0.05} label={say("音量", "Volume")} onChange={(x) => put("volume", String(Math.round(x * 100)))} /></Field>}</If>
      <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 13, color: colors().text, numberOfLines: 1 }}>{scene().set.wallpaper ? say(`墙纸：${scene().set.wallpaper!.split("/").at(-1)}`, `Wallpaper: ${scene().set.wallpaper!.split("/").at(-1)}`) : say("墙纸不变", "Same wallpaper")}</Text>
        <If when={scene().set.wallpaper}><Button title={say("不换", "Keep mine")} onPress={() => put("wallpaper", "")} /></If>
        <Button title={say("选墙纸", "Choose wallpaper")} onPress={() => void files.pick({ types: ["jpg", "jpeg", "png", "heic"] }).then(([path]) => path && put("wallpaper", path))} />
      </View>
      <Choices label={say("打开应用", "Open apps")} value="" options={appOptions(say("加一个要打开的应用", "Add an app to open")).filter((a) => !scene().open.includes(a.value))} onChange={(id) => id && set({ open: [...scene().open, id] })} />
      <Each of={scene().open}>{(id) => <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}><Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{app(id())}</Text><Button title={say("去掉", "Remove")} onPress={() => set({ open: scene().open.filter((x) => x !== id()) })} /></View>}</Each>
      <If when={scene().open.length}><Toggle label={say("离开时退出这些应用", "Quit them when leaving")} note={say("本来就开着的不关", "Apps that were already open stay open")} value={scene().close} onChange={(close) => set({ close })} /></If>
      <Text style={small}>{say("离开场景时自动恢复原样。期间你自己改过的，不去动它", "Everything goes back when the scene ends, except what you changed yourself in the meantime")}</Text>
      <Button title={say("存好", "Save")} onPress={() => void save().catch((error: Error) => toast(error.message, true))} />
    </Form>
  );
}
function All() {
  void send({});
  const shown = () => { const wanted = searchText().trim().toLowerCase(); return scenes().filter((s) => s.name.toLowerCase().includes(wanted)); };
  const up = (scene: Scene) => { const all = [...scenes()]; const at = all.findIndex((s) => s.id === scene.id); all.splice(at, 1); all.splice(Math.max(0, at - 1), 0, scene); return update(all); };
  return (
    <List
      header={<Text accessibilityLiveRegion="polite" style={{ paddingHorizontal: 16, paddingVertical: 10, fontSize: 13, lineHeight: 20, color: colors().text }}>{state()}</Text>}
      items={shown()}
      id={(scene) => scene.id}
      title={(scene) => scene.name}
      detail={(scene) => (scene.id === now().id ? say("正在用", "On now") : !scene.conditions.length ? say("手动", "By hand") : scene.on ? say("自动", "Automatic") : say("没开", "Off"))}
      selectFirst={searchText() !== ""}
      placeholder={say("找场景", "Find a scene")}
      empty={searchText() ? say("没有找到", "Nothing found") : say("还没有场景。按 ⌘N 建一个", "No scenes yet. Press ⌘N to make one")}
      actions={(scene) => [
        { title: say("换到这个", "Switch to it"), run: () => choose(scene.id) },
        { title: say("修改", "Edit"), shortcut: "mod+enter", run: () => openCommand("edit", { id: scene.id }) },
        ...(scene.conditions.length ? [{ title: scene.on ? say("不自动用它", "Stop using automatically") : say("自动用它", "Use automatically"), run: () => update(scenes().map((s) => (s.id === scene.id ? { ...s, on: !s.on } : s))) }] : []),
        { title: say("往前排，几个都对上时先用它", "Move up. Higher scenes win"), run: () => up(scene) },
        { title: say("删除", "Delete"), run: () => remove(scene) },
      ]}
      always={[
        { title: say("新建", "New"), shortcut: "mod+n", run: () => openCommand("edit") },
        ...(manual() ? [{ title: say("回到自动", "Back to automatic"), shortcut: "mod+shift+a", run: () => choose("") }] : []),
        ...(manual() === "none" ? [] : [{ title: say("不用场景，恢复原样", "Turn scenes off and restore"), run: () => choose("none") }]),
      ]}
    />
  );
}
beforeLeaving(() => new Promise<void>((done) => {
  bye = done;
  void send({ manual: "none", bye: true });
}));
widget.onPick(() => openCommand("list"));
tool(
  { list: { view: () => <All /> }, edit: { view: (input) => <Edit id={input.id} /> }, auto: { run: () => choose("").then(() => toast(say("场景回到自动", "Scenes are automatic"))) } },
  () => void Promise.all([scenes.ready, manual.ready]).then(() => { show(); if (scenes().length) void send({}); }),
  async (id) => {
    await scenes.ready;
    if (byId(id)) await choose(id);
  },
);
