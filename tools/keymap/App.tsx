import { Button, Choices, colors, Field, Form, say, setChrome, TextField, toast, Toggle, tool } from "atlas-sdk";
import { Image, signal, Text, View } from "nsh";
import { appName, apps } from "../shared/apps";
import { type Combo, parseKeys, showKeys } from "../shared/keys";
import { live } from "../shared/live";

interface Swap {
  /** 空的是所有应用。 */
  app: string;
  from: Combo;
  to: Combo;
}
const keys = live<{ on: boolean; caps: boolean; tap: string; hold: string; apps: Record<string, string>; swaps: Swap[] }, { stopped?: boolean }>(
  "keymap", { on: true, caps: true, tap: "caps", hold: "hyper", apps: {}, swaps: [] },
  (m) => {
    if (!m.stopped) return;
    toast(say("按键映射已停用，在 Atlas 里可以重新打开", "Key remapping is off. Turn it back on in Atlas"));
    void keys.change({ on: false });
  },
);
const Row = (props: { children: unknown; onRemove: () => void }) => (
  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 30 }}>
    {props.children as never}
    <Button title={say("去掉", "Remove")} onPress={props.onRemove} />
  </View>
);
function Setup() {
  setChrome({ search: false, title: say("按键映射", "Key remapper"), status: say("⌃⌥⌘⎋ 随时全部停用", "⌃⌥⌘⎋ turns everything off") });
  const letter = signal("");
  const [app, from, to] = [signal(""), signal(""), signal("")];
  const list = () => [{ value: "", title: say("所有应用", "All apps") }, ...apps("keymap").map((a) => ({ value: a.id, title: a.name }))];
  return (
    <Form>
      <Toggle label={say("开着", "On")} value={keys.now().on} onChange={(on) => keys.change({ on })} />
      <Toggle label={say("改大写锁定键", "Change Caps Lock")} value={keys.now().caps} onChange={(caps) => keys.change({ caps })} />
      <If when={keys.now().caps}>
        <View style={{ flexDirection: "row", gap: 24 }}>
          <Field label={say("单独按一下", "Tapped alone")}>
            <Choices label={say("单独按一下", "Tapped alone")} value={keys.now().tap} options={[{ value: "caps", title: say("大写锁定", "Caps Lock") }, { value: "source", title: say("换输入法", "Next input source") }, { value: "esc", title: "Esc" }, { value: "none", title: say("什么都不做", "Nothing") }]} onChange={(tap) => void keys.change({ tap })} />
          </Field>
          <Field label={say("按住时当作", "While held")}>
            <Choices label={say("按住时当作", "While held")} value={keys.now().hold} options={[{ value: "hyper", title: say("超级键（⌃⌥⇧⌘）", "Hyper (⌃⌥⇧⌘)") }, { value: "control", title: "⌃ Control" }]} onChange={(hold) => void keys.change({ hold })} />
          </Field>
        </View>
      </If>
      <If when={keys.now().caps && keys.now().hold === "hyper"}>
        <Field label={say("按住大写锁定再按字母，打开应用", "Hold Caps Lock and press a letter to open an app")}>
          <View style={{ gap: 6 }}>
            <Each of={Object.keys(keys.now().apps)}>
              {(key) => (
                <Row onRemove={() => { const { [key()]: _, ...rest } = keys.now().apps; void keys.change({ apps: rest }); }}>
                  <Text style={{ width: 40, fontSize: 13, fontWeight: 600, color: colors().text }}>{showKeys({ key: Number(key()), flags: 0 })}</Text>
                  <If when={apps("keymap").find((a) => a.id === keys.now().apps[key()])?.icon}>{(icon) => <Image src={icon()} style={{ width: 20, height: 20 }} />}</If>
                  <Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{appName("keymap", keys.now().apps[key()] ?? "")}</Text>
                </Row>
              )}
            </Each>
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
              <View style={{ width: 90 }}><TextField label={say("字母", "Letter")} value={letter()} onChange={(v) => letter.set(v.slice(-1))} /></View>
              <Choices
                label={say("打开哪个应用", "App to open")}
                value=""
                options={[{ value: "", title: say("选一个应用", "Choose an app") }, ...list().slice(1)]}
                onChange={(id) => {
                  const combo = parseKeys(letter());
                  if (!combo || !id) return toast(say("先写一个字母", "Enter a letter first"), true);
                  void keys.change({ apps: { ...keys.now().apps, [combo.key]: id } });
                  letter.set("");
                }}
              />
            </View>
          </View>
        </Field>
      </If>
      <Field label={say("把快捷键换成别的", "Swap shortcuts")} note={say("写成 ⌘⇧K 或 cmd+shift+k", "Write them like ⌘⇧K or cmd+shift+k")}>
        <View style={{ gap: 6 }}>
          <Each of={keys.now().swaps}>
            {(swap) => (
              <Row onRemove={() => void keys.change({ swaps: keys.now().swaps.filter((s) => s !== swap()) })}>
                <Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{say(`${swap().app ? appName("keymap", swap().app) : "所有应用"}里，${showKeys(swap().from)} 当作 ${showKeys(swap().to)}`, `In ${swap().app ? appName("keymap", swap().app) : "all apps"}, ${showKeys(swap().from)} acts as ${showKeys(swap().to)}`)}</Text>
              </Row>
            )}
          </Each>
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
            <Choices label={say("在哪个应用里", "In which app")} value={app()} options={list()} onChange={(v) => app.set(v)} />
            <View style={{ width: 110 }}><TextField label={say("按", "Press")} value={from()} onChange={(v) => from.set(v)} /></View>
            <View style={{ width: 110 }}><TextField label={say("当作", "Acts as")} value={to()} onChange={(v) => to.set(v)} /></View>
            <Button
              title={say("加上", "Add")}
              onPress={() => {
                const [a, b] = [parseKeys(from()), parseKeys(to())];
                if (!a || !b) return toast(say("快捷键没认出来", "Couldn’t read that shortcut"), true);
                void keys.change({ swaps: [...keys.now().swaps.filter((s) => s.app !== app() || showKeys(s.from) !== showKeys(a)), { app: app(), from: a, to: b }] });
                from.set("");
                to.set("");
              }}
            />
          </View>
        </View>
      </Field>
    </Form>
  );
}
tool({
  setup: { view: () => <Setup /> },
  toggle: {
    async run() {
      await keys.change({ on: !keys.now().on });
      toast(keys.now().on ? say("按键映射继续了", "Key remapping is on") : say("按键映射暂停了", "Key remapping is paused"));
    },
  },
}, () => void keys.start());
