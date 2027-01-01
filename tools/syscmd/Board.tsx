// 一页开关。左边上面是开关，亮着就是开；下面一排键是锁屏、睡眠这些，按了就做；右边直接找系统设置的哪一页。
import { accent, Act, AppsSetting, BAR, Desk, DeskBar, fade, inkOn, Looks, Nothing, openCommand, openInAtlas, page, perform, say, SearchBox, SettingGroup, Shortcuts, type Switch, Symbol, system } from "atlas-sdk";
import { cleanup, computed, Image, type InputRef, keymap, List, Scroll, signal, Text, View } from "nsh";
import { TitleBar } from "nsh/base";
import { currentWindow } from "nsh/desktop";
import { type Deed, deeds } from "./deeds";
import { find, load as loadPages, openPage, pages } from "./pages";

const SYMBOLS: Record<string, string> = {
  dark: "moon.fill", night: "sunset.fill", truetone: "sun.max.fill", mic: "mic.slash.fill", sound: "speaker.slash.fill", wifi: "wifi", bluetooth: "dot.radiowaves.left.and.right",
  desktop: "eye.slash.fill", hidden: "eye.fill", extensions: "textformat.abc", dock: "dock.rectangle", stage: "squares.leading.rectangle",
};
const GROUPS: { title: () => string; ids: string[] }[] = [
  { title: () => say("屏幕", "Display"), ids: ["dark", "night", "truetone"] },
  { title: () => say("声音和连接", "Sound and connections"), ids: ["mic", "sound", "wifi", "bluetooth"] },
  { title: () => say("桌面和访达", "Desktop and Finder"), ids: ["desktop", "hidden", "extensions", "dock", "stage"] },
];
/** `quit` 和 `disks` 先列出来让用户挑，别的按了就做。 */
const KEYS: { id: Deed | "quit" | "disks"; symbol: string; title: () => string }[][] = [
  [
    { id: "lock", symbol: "lock.fill", title: () => say("锁屏", "Lock") },
    { id: "sleep", symbol: "moon.zzz.fill", title: () => say("睡眠", "Sleep") },
    { id: "display-off", symbol: "display", title: () => say("关显示器", "Display off") },
    { id: "screensaver", symbol: "sparkles.tv", title: () => say("屏保", "Screen saver") },
  ],
  [
    { id: "hide-others", symbol: "square.on.square.dashed", title: () => say("隐藏其他", "Hide others") },
    { id: "quit", symbol: "xmark.app.fill", title: () => say("退出应用", "Quit apps") },
    { id: "disks", symbol: "eject.fill", title: () => say("推出磁盘", "Eject disks") },
    { id: "empty-trash", symbol: "trash.fill", title: () => say("清空废纸篓", "Empty Trash") },
  ],
  [
    { id: "log-out", symbol: "rectangle.portrait.and.arrow.right", title: () => say("退出登录", "Log out") },
    { id: "restart", symbol: "arrow.clockwise", title: () => say("重新启动", "Restart") },
    { id: "shut-down", symbol: "power", title: () => say("关机", "Shut down") },
  ],
];

const Head = (props: { children: string }) => <Text role="header" style={{ fontSize: 12, fontWeight: 600, color: page().sub }}>{props.children}</Text>;

export function Board(props: { settings: boolean }) {
  const settings = signal(props.settings);
  return <Desk><If when={settings()} else={<Panel />}><Prefs back={() => settings.set(false)} /></If></Desk>;
}

function Panel() {
  const all = signal<Switch[] | null>(null);
  const problem = signal("");
  const load = () => system.switches().then((found) => { all.set(found); problem.set(""); }, (error: Error) => problem.set(error.message));
  void load();
  // 在别处改了，回到窗口时跟上
  const stop = currentWindow().on("focusChange", ({ focused }) => focused && void load());
  cleanup(stop);
  const flip = (one: Switch) => perform(async () => {
    try {
      const { on } = await system.setSwitch(one.id, !one.on);
      all.update((now) => now && now.map((s) => (s.id === one.id ? { ...s, on } : s)));
    } catch (error) {
      await load();
      throw error;
    }
  });
  const groups = () => GROUPS.map(({ title, ids }) => ({ title: title(), rows: (all() ?? []).filter((s) => ids.includes(s.id)) })).filter((g) => g.rows.length);
  /** 一排放几个跟着窗口走，每排占满。 */
  const wide = signal(664);
  const across = () => Math.max(3, Math.floor((wide() + 10) / 128));
  const lit = () => (all() ?? []).filter((s) => s.on).length;
  return (
    <View style={{ flex: 1, flexDirection: "row" }}>
      <View style={{ flex: 1 }}>
        <TitleBar style={{ height: BAR, paddingLeft: 98, gap: 10, alignItems: "center" }}>
          <Text role="header" style={{ fontSize: 17, fontWeight: 700, color: page().text }}>{say("快捷开关", "Quick toggles")}</Text>
          <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{all() ? say(`${lit()} 个已打开`, `${lit()} on`) : ""}</Text>
        </TitleBar>
        <If when={all()} else={<If when={problem()}>{(why) => <Nothing symbol="switch.2" title={say("无法读取开关状态", "Couldn’t read the switches")} note={why()}><Act title={say("重试", "Try again")} onPress={load} /></Nothing>}</If>}>
          <Scroll style={{ flex: 1 }}>
            <View onLayout={({ bounds }) => wide.set(bounds.size.width - 42)} style={{ paddingLeft: 22, paddingRight: 20, paddingTop: 4, paddingBottom: 20, gap: 18 }}>
              <Each of={groups()} key={(g) => g.title}>
                {(group) => (
                  <View style={{ gap: 9 }}>
                    <Head>{group().title}</Head>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                      <Each of={group().rows} key={(s) => s.id}>{(one) => <Tile one={one()} width={Math.floor((wide() - 10 * (across() - 1)) / across())} onPress={() => flip(one())} />}</Each>
                    </View>
                  </View>
                )}
              </Each>
            </View>
          </Scroll>
        </If>
        <Keys />
      </View>
      <Finder />
    </View>
  );
}

/** 一个开关：整块都能按，亮着就是开。 */
function Tile(props: { one: Switch; width: number; onPress: () => void }) {
  const on = () => props.one.on;
  const ink = () => (on() ? inkOn(accent()) : page().text);
  return (
    <View
      role="switch"
      accessibilityLabel={props.one.name}
      accessibilityState={{ checked: on() }}
      onPress={props.onPress}
      hoverStyle={{ opacity: 0.9 }}
      activeStyle={{ opacity: 0.7 }}
      style={{ width: props.width, height: 92, padding: 13, borderRadius: 20, justifyContent: "space-between", backgroundColor: on() ? accent() : page().water }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Symbol name={SYMBOLS[props.one.id] ?? "switch.2"} size={19} color={on() ? ink() : page().sub} />
        <Text style={{ fontSize: 12, fontWeight: on() ? 600 : 400, color: on() ? ink() : page().sub }}>{on() ? say("开", "On") : say("关", "Off")}</Text>
      </View>
      <Text style={{ fontSize: 13, lineHeight: 16, fontWeight: 600, numberOfLines: 2, color: ink() }}>{props.one.name}</Text>
    </View>
  );
}

const press = (id: Deed | "quit" | "disks") => (id === "quit" || id === "disks" ? openCommand(id) : deeds[id]());
/** 按了就做的一排键，三组。 */
function Keys() {
  return (
    <View style={{ paddingVertical: 14, paddingHorizontal: 16, gap: 10, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore }}>
      <Each of={KEYS} key="index">
        {(group) => (
          <View role="group" style={{ flexGrow: group().length, flexBasis: 0, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 18, flexDirection: "row", backgroundColor: page().water }}>
            <Each of={group()} key={(k) => k.id}>
              {(key) => (
                <View role="button" accessibilityLabel={key().title()} onPress={() => void perform(() => press(key().id))} style={{ flex: 1, paddingHorizontal: 2, gap: 5, alignItems: "center" }} hoverStyle={{ opacity: 0.75 }} activeStyle={{ opacity: 0.55 }}>
                  <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: fade(accent(), 0.15) }}><Symbol name={key().symbol} size={15} color={accent()} /></View>
                  <Text style={{ fontSize: 11, lineHeight: 14, textAlign: "center", numberOfLines: 2, color: page().text }}>{key().title()}</Text>
                </View>
              )}
            </Each>
          </View>
        )}
      </Each>
    </View>
  );
}

/** 右边：找系统设置里的一项，点了直接打开那一页。 */
function Finder() {
  const text = signal("");
  const problem = signal("");
  let box: InputRef | undefined;
  loadPages().catch((error: Error) => problem.set(error.message));
  keymap.bind("mod+f", () => box?.focus(), { when: "always", scope: "window" });
  const rows = computed(() => find(pages() ?? [], text()));
  return (
    <View style={{ width: 292, backgroundColor: page().water, borderLeftWidth: 1, borderColor: page().shore }}>
      <DeskBar title={say("系统设置", "System Settings")} />
      <View style={{ paddingHorizontal: 14, paddingBottom: 10 }}>
        <SearchBox handle={(node) => (box = node)} label={say("查找，例如录屏、登录项", "Find, such as keyboard or login items")} value={text()} onChange={text.set} onSubmit={() => rows()[0] && text().trim() && void perform(() => openPage(rows()[0]!))} />
      </View>
      <If when={rows().length} else={
        <Text style={{ paddingHorizontal: 22, paddingTop: 8, fontSize: 13, lineHeight: 19, color: page().sub }}>{problem() || (pages() ? say("系统设置里没有找到这一项，请换个词再试", "Nothing matches. Try another word.") : "")}</Text>
      }>
        <List each={rows()} keyExtractor={(row) => row.key} estimatedItemSize={40} style={{ flex: 1 }}>
          {(row) => (
            <View role="button" accessibilityLabel={row().title} onPress={() => void perform(() => openPage(row()))} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 40, marginHorizontal: 8, paddingHorizontal: 10, gap: 10, borderRadius: 9, flexDirection: "row", alignItems: "center" }}>
              <Image src={row().page.icon} style={{ width: 22, height: 22 }} accessibilityLabel="" />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13, numberOfLines: 1, color: page().text }}>{row().title}</Text>
                <If when={row().anchor}><Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{row().page.name}</Text></If>
              </View>
            </View>
          )}
        </List>
      </If>
    </View>
  );
}

/** 设置：主要是给常用的几条配键，照窗口里的分法排。 */
function Prefs(props: { back: () => void }) {
  keymap.bind("escape", props.back, { when: "always", scope: "window" });
  return (
    <View style={{ flex: 1 }}>
      <TitleBar style={{ height: BAR, paddingLeft: 98, paddingRight: 16, gap: 10, alignItems: "center" }}>
        <Act bare symbol="chevron.left" title={say("返回开关", "Back to the switches")} onPress={props.back} />
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{say("系统命令设置", "System commands settings")}</Text>
        <Act title={say("权限和卸载", "Permissions and uninstall")} symbol="arrow.up.forward" onPress={openInAtlas} />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 28, gap: 24 }}>
          <Looks width={118} />
          <SettingGroup title={say("全部退出时保留的应用", "Apps to keep when quitting all")}>
            <View style={{ paddingVertical: 11, gap: 9 }}>
              <AppsSetting id="keep" label={say("全部退出时保留的应用", "Apps to keep when quitting all")} />
              <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("单独退出应用时不受影响", "You can still quit them one by one")}</Text>
            </View>
          </SettingGroup>
          <Text style={{ fontSize: 13, lineHeight: 19, color: page().sub }}>{say("为常用命令设置快捷键，在任何应用里都可使用。关机、重新启动和清空废纸篓前仍会先询问你。", "Give the ones you use a shortcut that works in any app. Shutting down, restarting and emptying the Trash still ask first.")}</Text>
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 20 }}>
            <View style={{ flex: 1, gap: 24 }}>
              <SettingGroup title={say("开关", "Switches")}><Shortcuts only={["toggles", "dark", "mic", "desktop"]} /></SettingGroup>
              <SettingGroup title={say("暂时离开", "Stepping away")}><Shortcuts only={["lock", "sleep", "display-off", "screensaver"]} /></SettingGroup>
            </View>
            <View style={{ flex: 1, gap: 24 }}>
              <SettingGroup title={say("整理", "Tidy up")}><Shortcuts only={["quit", "quit-all", "hide-others", "disks", "eject", "empty-trash"]} /></SettingGroup>
              <SettingGroup title={say("系统", "System")}><Shortcuts only={["pages", "log-out", "restart", "shut-down"]} /></SettingGroup>
            </View>
          </View>
        </View>
      </Scroll>
    </View>
  );
}
