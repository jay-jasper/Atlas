// 工具自己的设置页用的零件。清单里的设置不用写界面，`SettingsPage` 照着画一页；
// 想要自己的样子，就用 `setting`、`saveSetting` 和这里的零件自己摆，入口写在 `tool` 的最后一项。
import { Image, type JSX, resource, Scroll, signal, Text, View } from "nsh";
import { Input, ShortcutInput, TitleBar } from "nsh/base";
import { commands, type Hotkey } from "./commands";
import { accent, Act, BAR, Desk, fade, page, Sheet, Symbol } from "./Desk";
import { Choices, Toggle } from "./Form";
import { call, look, post, say, setting, settingValues, toast } from "./host";

interface Setting {
  id: string;
  type: "switch" | "select" | "text" | "number" | "apps";
  title: string;
  note?: string | null;
  options: { value: string; title: string }[];
  value: unknown;
}

let opener: () => unknown = () => {};
export const setOpener = (open: () => unknown) => void (opener = open);
/** 打开这个工具的设置。用户在 Atlas 的“工具”页点“设置”，也是到这里。 */
export const openSettings = () => void opener();
/** 去 Atlas 里管这个工具：权限、更新、卸载。 */
export const openInAtlas = () => post("ui.card");

/** 改一项设置，没存上就告诉用户。 */
export async function saveSetting(id: string, value: unknown): Promise<void> {
  try {
    await call("settings.set", { id, value });
  } catch (error) {
    console.warn(String(error));
    toast(say("未能保存，请重试", "Couldn’t save that. Try again"), true);
  }
}

/** 设置页里的一行：左边是什么，右边放控件。 */
export function SettingRow(props: { title: string; note?: string | null; children?: JSX.Element }) {
  return (
    <View style={{ minHeight: 44, paddingVertical: 9, gap: 14, flexDirection: "row", alignItems: "center" }}>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ fontSize: 13, color: page().text }}>{props.title}</Text>
        <If when={props.note}>{(note) => <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{note()}</Text>}</If>
      </View>
      {props.children}
    </View>
  );
}

/** 清单里一项选应用的设置：选过的排成小块，点叉去掉，点加号在系统的窗口里选。 */
export function AppsSetting(props: { id: string; label: string }) {
  const ids = () => setting<string[] | undefined>(props.id) ?? [];
  const known = resource(() => ids(), () => call<{ id: string; name: string; icon: string | null }[]>("settings.apps", { id: props.id }).catch(() => []));
  const shown = () => ids().map((id) => known()?.find((app) => app.id === id) ?? { id, name: id, icon: null });
  const add = () => call("settings.addApps", { id: props.id }).catch((error: unknown) => console.warn(String(error)));
  return (
    <View role="group" accessibilityLabel={props.label} style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
      <Each of={shown()} key={(app) => app.id}>
        {(app) => (
          <View style={{ height: 30, paddingLeft: 7, paddingRight: 4, gap: 6, borderRadius: 9, flexDirection: "row", alignItems: "center", backgroundColor: page().selected }}>
            <If when={app().icon} else={<Symbol name="app.dashed" size={14} />}>{(icon) => <Image src={icon()} style={{ width: 18, height: 18 }} />}</If>
            <Text style={{ maxWidth: 160, fontSize: 12, numberOfLines: 1, color: page().text }}>{app().name}</Text>
            <View role="button" accessibilityLabel={say(`移除 ${app().name}`, `Remove ${app().name}`)} onPress={() => void saveSetting(props.id, ids().filter((id) => id !== app().id))} hoverStyle={{ backgroundColor: page().shore }} style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" }}>
              <Symbol name="xmark" size={8} color={page().sub} />
            </View>
          </View>
        )}
      </Each>
      <View role="button" accessibilityLabel={say(`添加应用，${props.label}`, `Add apps, ${props.label}`)} onPress={() => void add()} hoverStyle={{ backgroundColor: page().shore }} style={{ height: 30, paddingHorizontal: 11, gap: 6, borderRadius: 9, borderWidth: 1, borderStyle: "dashed", borderColor: fade(page().sub, 0.5), flexDirection: "row", alignItems: "center" }}>
        <Symbol name="plus" size={10} color={page().text} />
        <Text style={{ fontSize: 12, color: page().text }}>{say("添加应用", "Add apps")}</Text>
      </View>
    </View>
  );
}

/** 这个工具的命令和键，点框就录。`only` 只列这几条。 */
export function Shortcuts(props: { only?: string[] }) {
  const keys = signal<Hotkey[]>([]);
  const load = () => commands.hotkeys().then((all) => keys.set(all), (error: unknown) => console.warn(String(error)));
  void load();
  const shown = () => keys().filter((one) => !props.only || props.only.includes(one.id));
  // 登记要一点时间，过一会儿再看能不能用
  return <Each of={shown()} key={(one) => one.id}>{(one) => <KeyLine one={one()} changed={() => setTimeout(() => void load(), 250)} />}</Each>;
}

function KeyLine(props: { one: Hotkey; changed: () => void }) {
  const focused = signal(false);
  const record = async (keys: string) => {
    if (!(await commands.setHotkey(props.one.id, keys).catch(() => false))) toast(say("此快捷键无法使用，需要包含 ⌘、⌥ 或 ⌃", "That shortcut won’t work. Include ⌘, ⌥ or ⌃"), true);
    props.changed();
  };
  return (
    <SettingRow title={props.one.title} note={props.one.problem}>
      <ShortcutInput
        accessibilityLabel={say(`${props.one.title}的快捷键`, `Shortcut for ${props.one.title}`)}
        placeholder={say("录制快捷键", "Record shortcut")}
        value={props.one.keys}
        onChange={({ value }) => void record(value)}
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        class="text-sm"
        style={{ ...{ color: props.one.keys ? page().text : page().sub }, minWidth: 104, height: 28, paddingHorizontal: 10, borderRadius: 8, justifyContent: "center", backgroundColor: page().selected, boxShadow: focused() ? `0 0 0 2px ${accent()}` : "none" }}
      />
    </SettingRow>
  );
}

/** 工具自己的几套样子，每套画一个小窗口，点了马上换。没有 `looks` 的什么也不画。 */
export function Looks(props: { width?: number }) {
  const wide = () => props.width ?? 88;
  const all = () => (look().looks.length ? [...look().looks, { id: "follow", name: say("与 Atlas 一致", "Match Atlas"), panel: "", text: "", selected: "", accent: "" }] : []);
  return (
    <View role="radiogroup" accessibilityLabel={say("样式", "Look")} style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
      <Each of={all()} key={(one) => one.id}>
        {(one) => {
          const on = () => look().look === one().id;
          const bar = (width: number, color: string) => <View style={{ width: width * (wide() / 88), height: 4, borderRadius: 2, backgroundColor: color }} />;
          return (
            <View role="radio" accessibilityLabel={one().name} accessibilityState={{ checked: on() }} onPress={() => post("ui.look", { id: one().id })} style={{ width: wide(), gap: 5 }}>
              <View style={{ height: Math.round(wide() * 0.66), padding: 2, borderRadius: 12, borderWidth: 2, borderColor: on() ? accent() : "transparent" }}>
                <If when={one().panel} else={
                  <View style={{ flex: 1, borderRadius: 8, borderWidth: 1, borderStyle: "dashed", borderColor: fade(page().sub, 0.5), alignItems: "center", justifyContent: "center" }}><Symbol name="link" size={14} /></View>
                }>
                  <View style={{ flex: 1, flexDirection: "row", borderRadius: 8, overflow: "hidden", borderWidth: 1, borderColor: fade(page().text, 0.14), backgroundColor: one().panel }}>
                    <View style={{ width: "28%", padding: 5, gap: 4, backgroundColor: one().selected }}>{bar(14, one().accent)}{bar(11, fade(one().text, 0.4))}{bar(13, fade(one().text, 0.4))}</View>
                    <View style={{ flex: 1, padding: 6, gap: 5 }}>{bar(24, one().text)}{bar(34, fade(one().text, 0.35))}<View style={{ width: 16, height: 9, borderRadius: 5, backgroundColor: one().accent }} /></View>
                  </View>
                </If>
              </View>
              <Text style={{ fontSize: 12, textAlign: "center", numberOfLines: 1, fontWeight: on() ? 600 : 400, color: page().text }}>{one().name}</Text>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

/** 清单里的一项设置，按它的种类画控件。 */
function Line(props: { setting: Setting }) {
  const one = () => props.setting;
  const save = (value: unknown) => void saveSetting(one().id, value);
  const { type } = props.setting;
  const field = signal(String(one().value ?? ""));
  const write = (text: string) => {
    field.set(text);
    if (type === "text") save(text);
    else if (text.trim() && Number.isFinite(Number(text))) save(Number(text));
  };
  return (
    <If when={type !== "apps"} else={
      <View style={{ paddingVertical: 11, gap: 9 }}>
        <Text style={{ fontSize: 13, color: page().text }}>{one().title}</Text>
        <AppsSetting id={one().id} label={one().title} />
        <If when={one().note}>{(note) => <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{note()}</Text>}</If>
      </View>
    }>
      <SettingRow title={one().title} note={one().note}>
        <If when={type === "switch"}><Toggle bare label={one().title} value={one().value === true} onChange={save} /></If>
        <If when={type === "select"}><Choices label={one().title} value={String(one().value ?? "")} options={one().options} onChange={save} /></If>
        <If when={type === "number" || type === "text"}>
          <Input accessibilityLabel={one().title} autoCorrect={false} value={field()} onChange={({ value }) => write(value)} style={{ width: type === "number" ? 72 : 200, height: 28, paddingHorizontal: 10, borderRadius: 8, fontSize: 13, color: page().text, backgroundColor: page().selected }} />
        </If>
      </SettingRow>
    </If>
  );
}

/** 一块设置，上面是名字。行和行之间一条细线。 */
export function SettingGroup(props: { title: string; children?: JSX.Element }) {
  return (
    <View style={{ gap: 8 }}>
      <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.title}</Text>
      <Sheet style={{ paddingHorizontal: 16, paddingVertical: 3 }}>{props.children}</Sheet>
    </View>
  );
}

/** 没有写自己的设置界面的工具用这一页：样子、清单里的设置、快捷键。 */
/** 现成的设置页。工具自己的几行写在里面，例如 `<SettingGroup title="AI"><AiLine /></SettingGroup>`。 */
export function SettingsPage(props: { children?: JSX.Element }) {
  const all = resource(() => settingValues(), () => call<Setting[] | null>("settings.list", {}).then((list) => list ?? []));
  const keys = resource(() => commands.hotkeys().catch(() => []));
  return (
    <Desk>
      <TitleBar style={{ height: BAR, paddingLeft: 98, paddingRight: 16, alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{say("设置", "Settings")}</Text>
        <Act title={say("权限和卸载", "Permissions and uninstall")} symbol="arrow.up.forward" onPress={openInAtlas} />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 28, gap: 24 }}>
          <If when={look().looks.length}><Looks width={118} /></If>
          <If when={all()?.length}><SettingGroup title={say("工作方式", "How it works")}><Each of={all()!} key={(one) => one.id}>{(one) => <Line setting={one()} />}</Each></SettingGroup></If>
          {props.children}
          <If when={keys()?.length}><SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup></If>
        </View>
      </Scroll>
    </Desk>
  );
}
