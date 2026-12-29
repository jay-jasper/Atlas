// 大窗口右上角的一个按钮：换这个工具自己的样子，改它的设置。`DeskBar` 里自带，自己画顶栏的放一个 `<Tune />`。
import { Scroll, signal, Text, View } from "nsh";
import { Input, Popover, ShortcutInput } from "nsh/base";
import { commands, type Hotkey } from "./commands";
import { accent, Act, fade, page, Symbol } from "./Desk";
import { Choices, Toggle } from "./Form";
import { call, look, post, say, toast } from "./host";

interface Setting {
  id: string;
  type: "switch" | "select" | "text" | "number" | "apps";
  title: string;
  note?: string | null;
  options: { value: string; title: string }[];
  value: unknown;
}

export function Tune() {
  const open = signal(false);
  const title = () => (look().looks.length ? say("样子和设置", "Look and settings") : say("设置", "Settings"));
  return (
    <Popover
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="bottom"
      align="end"
      offset={6}
      margin={12}
      popupStyle={{ width: 316, maxHeight: 520, borderRadius: 16, overflow: "hidden", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.1)}, 0 16px 44px rgba(0, 0, 0, 0.28)` }}
      trigger={
        <View role="button" accessibilityLabel={title()} accessibilityState={{ expanded: open() }} hoverStyle={{ backgroundColor: page().shore }} style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: open() ? page().selected : "transparent" }}>
          <Symbol name={look().looks.length ? "paintpalette" : "gearshape"} size={14} color={page().text} />
        </View>
      }
    >
      <TuneBody close={() => open.set(false)} />
    </Popover>
  );
}

/** 弹出来的内容，每次打开都重新读一遍设置。 */
export function TuneBody(props: { close: () => void }) {
  const settings = signal<Setting[]>([]);
  const load = () => call<Setting[] | null>("settings.list", {}).then((all) => settings.set(all ?? []), (error: unknown) => console.warn(String(error)));
  const save = (id: string, value: unknown) =>
    call("settings.set", { id, value }).then(load, (error: unknown) => {
      console.warn(String(error));
      toast(say("没存上，再试一次", "Couldn’t save that. Try again"), true);
    });
  void load();
  const keys = signal<Hotkey[]>([]);
  const loadKeys = () => commands.hotkeys().then((all) => keys.set(all), (error: unknown) => console.warn(String(error)));
  void loadKeys();
  return (
    <Scroll>
      <View class={look().font} style={{ padding: 16, gap: 18 }}>
        <If when={look().looks.length}><Looks /></If>
        <If when={keys().length}>
          <View style={{ gap: 6 }}>
            <Text role="header" style={{ fontSize: 12, fontWeight: 600, color: page().sub }}>{say("快捷键", "Shortcuts")}</Text>
            <Each of={keys()} key={(one) => one.id}>{(one) => <KeyLine one={one()} changed={() => setTimeout(() => void loadKeys(), 250)} />}</Each>
          </View>
        </If>
        <Each of={settings()} key={(one) => one.id}>{(one) => <Line setting={one()} save={(value) => void save(one().id, value)} />}</Each>
        <Act title={say("权限和选应用", "Permissions and app lists")} symbol="arrow.up.forward" onPress={() => { props.close(); post("ui.card"); }} />
      </View>
    </Scroll>
  );
}

/** 一条命令和它的键。点框录新的，退格去掉。登记要一点时间，过一会儿再看能不能用。 */
function KeyLine(props: { one: Hotkey; changed: () => void }) {
  const focused = signal(false);
  const record = async (keys: string) => {
    if (!(await commands.setHotkey(props.one.id, keys).catch(() => false))) toast(say("这个键用不了，要带上 ⌘、⌥ 或 ⌃", "That shortcut won’t work. Include ⌘, ⌥ or ⌃"), true);
    props.changed();
  };
  return (
    <View style={{ gap: 2 }}>
      <View style={{ minHeight: 28, gap: 12, flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{props.one.title}</Text>
        <ShortcutInput
          accessibilityLabel={say(`${props.one.title}的快捷键`, `Shortcut for ${props.one.title}`)}
          placeholder={say("录快捷键", "Record")}
          value={props.one.keys}
          onChange={({ value }) => void record(value)}
          onFocus={() => focused.set(true)}
          onBlur={() => focused.set(false)}
          class="text-sm"
          style={{ ...{ color: props.one.keys ? page().text : page().sub }, minWidth: 96, height: 26, paddingHorizontal: 9, borderRadius: 8, justifyContent: "center", backgroundColor: page().selected, boxShadow: focused() ? `0 0 0 2px ${accent()}` : "none" }}
        />
      </View>
      <If when={props.one.problem}>{(why) => <Text style={{ fontSize: 12, color: page().sub }}>{why()}</Text>}</If>
    </View>
  );
}

/** 每套画一个小窗口，点了马上换。 */
function Looks() {
  return (
    <View role="radiogroup" accessibilityLabel={say("样子", "Look")} style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        <Each of={look().looks} key={(one) => one.id}>
          {(one) => {
            const on = () => look().look === one().id;
            const bar = (width: number, color: string) => <View style={{ width, height: 4, borderRadius: 2, backgroundColor: color }} />;
            return (
              <View role="radio" accessibilityLabel={one().name} accessibilityState={{ checked: on() }} onPress={() => post("ui.look", { id: one().id })} style={{ width: 88, gap: 5 }}>
                <View style={{ height: 58, padding: 2, borderRadius: 12, borderWidth: 2, borderColor: on() ? accent() : "transparent" }}>
                  <View style={{ flex: 1, flexDirection: "row", borderRadius: 8, overflow: "hidden", borderWidth: 1, borderColor: fade(page().text, 0.14), backgroundColor: one().panel }}>
                    <View style={{ width: 24, padding: 5, gap: 4, backgroundColor: one().selected }}>{bar(14, one().accent)}{bar(11, fade(one().text, 0.4))}{bar(13, fade(one().text, 0.4))}</View>
                    <View style={{ flex: 1, padding: 6, gap: 5 }}>{bar(24, one().text)}{bar(34, fade(one().text, 0.35))}<View style={{ width: 16, height: 9, borderRadius: 5, backgroundColor: one().accent }} /></View>
                  </View>
                </View>
                <Text style={{ fontSize: 12, textAlign: "center", numberOfLines: 1, fontWeight: on() ? 600 : 400, color: page().text }}>{one().name}</Text>
              </View>
            );
          }}
        </Each>
      </View>
      <View role="radio" accessibilityLabel={say("跟 Atlas 一样", "Same as Atlas")} accessibilityState={{ checked: look().look === "follow" }} onPress={() => post("ui.look", { id: "follow" })} hoverStyle={{ backgroundColor: page().shore }} style={{ height: 30, paddingHorizontal: 10, gap: 8, borderRadius: 9, flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 13, color: page().text }}>{say("跟 Atlas 一样", "Same as Atlas")}</Text>
        <If when={look().look === "follow"}><Symbol name="checkmark" size={12} color={accent()} /></If>
      </View>
    </View>
  );
}

function Line(props: { setting: Setting; save: (value: unknown) => void }) {
  const one = () => props.setting;
  const number = one().type === "number";
  const field = signal(String(one().value ?? ""));
  const write = (text: string) => {
    field.set(text);
    if (!number) props.save(text);
    else if (text.trim() && Number.isFinite(Number(text))) props.save(Number(text));
  };
  return (
    <If when={one().type !== "switch"} else={<Toggle label={one().title} note={one().note ?? undefined} value={one().value === true} onChange={props.save} />}>
      <View style={{ gap: 6 }}>
        <View style={{ minHeight: 26, gap: 12, flexDirection: "row", alignItems: "center" }}>
          <Text style={{ flex: 1, fontSize: 13, color: page().text }}>{one().title}</Text>
          <If when={one().type === "select"}><Choices label={one().title} value={String(one().value ?? "")} options={one().options} onChange={props.save} /></If>
          <If when={number || one().type === "text"}>
            <Input accessibilityLabel={one().title} autoCorrect={false} value={field()} onChange={({ value }) => write(value)} style={{ width: number ? 64 : 140, height: 26, paddingHorizontal: 9, borderRadius: 8, fontSize: 13, color: page().text, backgroundColor: page().selected }} />
          </If>
          {/* 选应用要系统的应用列表，在 Atlas 里选 */}
          <If when={one().type === "apps"}><Text style={{ fontSize: 12, color: page().sub }}>{say(`${Array.isArray(one().value) ? (one().value as unknown[]).length : 0} 个应用`, `${Array.isArray(one().value) ? (one().value as unknown[]).length : 0} apps`)}</Text></If>
        </View>
        <If when={one().note}>{(note) => <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{note()}</Text>}</If>
      </View>
    </If>
  );
}
