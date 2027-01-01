// 切换器自己的窗口：上面画着按住 ⌥ 出来的那一排，点旁边的键就照着动，换个数看窗口多了怎么变；下面画着程序坞和它的预览。
import { accent, Act, AppsSetting, call, Desk, DeskBar, fade, inkOn, page, perform, say, saveSetting, screen, Segments, setting, SettingRow, Symbol, Toggle } from "atlas-sdk";
import { Image, type JSX, platform, resource, Scroll, signal, Text, View } from "nsh";
import { windowState } from "nsh/desktop";
import { type Chosen, split } from "./yield";

interface Card {
  app: () => string;
  title: () => string;
  symbol: string;
  find: string;
  /** 右下角的小图标：在别的桌面、全屏。 */
  mark?: string;
}
/** 画里的窗口都是编的。 */
const NOTES: Card = { app: () => say("备忘录", "Notes"), title: () => say("第三章 初稿", "Chapter three"), symbol: "note.text", find: "beiwanglu bwl notes" };
const CARDS: Card[] = [
  { app: () => say("浏览器", "Browser"), title: () => say("城市漫步路线", "City walks"), symbol: "safari", find: "liulanqi" },
  NOTES,
  { ...NOTES, title: () => say("购物清单", "Shopping list") },
  { app: () => say("邮件", "Mail"), title: () => say("收件箱", "Inbox"), symbol: "envelope", find: "youjian", mark: "square.on.square" },
];
/** 窗口多了自己变小，画里换个数看看。 */
const MANY = { "5": 4, "20": 20, "60": 60 } as const;
type Many = keyof typeof MANY;
interface Scene {
  cards: Card[];
  chosen: number;
  note: string;
}
const hint = () => say("输入以查找　　W 关闭　　M 最小化　　H 隐藏　　Q 退出", "Type to find    W close    M minimize    H hide    Q quit");

/** Windows 上没有程序坞那几样，见 `App.tsx`。 */
const mac = platform.os !== "windows";
const on = () => setting("on") !== false;
const dock = () => setting("dock") === true;
const mod = () => (mac && setting("key") === "cmd" ? "⌘" : "⌥");

export function Setup() {
  const first = (): Scene => ({ cards: CARDS, chosen: 1, note: "" });
  const scene = signal(first());
  // 去系统设置里打开以后回来，马上看得到
  const again = signal(0);
  const many = signal<Many>("5");
  const pictures = resource(() => `${windowState()?.focused} ${again()}`, () => screen.access().catch(() => true));
  const askPictures = async () => {
    await screen.allow();
    again.set(again() + 1);
  };
  const without = (gone: (card: Card) => boolean, note: string): Scene => {
    const cards = scene().cards.filter((c) => !gone(c));
    return cards.length ? { cards, chosen: Math.min(scene().chosen, cards.length - 1), note } : first();
  };
  const now = () => scene().cards[scene().chosen]!;
  const step = (by: number) => scene.set({ ...scene(), note: "", chosen: (scene().chosen + by + scene().cards.length) % scene().cards.length });
  const KEYS: { keys: () => string; does: () => string; run: () => void }[] = [
    { keys: () => "Tab", does: () => say("下一个窗口，加 ⇧ 为上一个", "Next window. Add ⇧ for the previous one."), run: () => step(1) },
    { keys: () => "`", does: () => say("仅显示此应用的窗口", "Show only this app’s windows"), run: () => scene.set({ cards: CARDS.filter((c) => c.symbol === NOTES.symbol), chosen: 1, note: "" }) },
    { keys: () => say("b w l", "n o t"), does: () => say("输入以查找，中文名支持拼音或首字母", "Type to find a window"), run: () => scene.set({ cards: CARDS.filter((c) => c.symbol === NOTES.symbol), chosen: 0, note: say("查找：bwl", "Find: not") }) },
    { keys: () => "W", does: () => say("关闭此窗口", "Close this window"), run: () => { const one = now(); scene.set(without((c) => c === one, "")); } },
    { keys: () => "M", does: () => say("最小化并排到最后", "Minimize and move to the end"), run: () => { const one = now(); scene.set({ ...scene(), cards: [...scene().cards.filter((c) => c !== one), one], note: "" }); } },
    { keys: () => "H", does: () => (mac ? say("隐藏此应用，排到最后", "Hide the app and move it to the end") : say("最小化此应用的全部窗口", "Minimize all of the app’s windows")), run: () => { const { symbol } = now(); scene.set({ ...scene(), cards: [...scene().cards.filter((c) => c.symbol !== symbol), ...scene().cards.filter((c) => c.symbol === symbol)], note: "" }); } },
    { keys: () => "Q Q", does: () => say("按两次退出此应用", "Press twice to quit the app"), run: () => {
      const one = now();
      const question = say(`再按一次 Q 以退出“${one.app()}”`, `Press Q again to quit ${one.app()}`);
      scene.set(scene().note === question ? without((c) => c.symbol === one.symbol, "") : { ...scene(), note: question });
    } },
    { keys: () => "/", does: () => say("要查找以 W、M、H、Q 开头的名称，请先按此键", "Press this first to find names starting with W, M, H or Q"), run: () => scene.set({ ...scene(), note: say("查找窗口：继续输入", "Find a window: keep typing") }) },
    { keys: () => "Esc", does: () => say("取消", "Cancel"), run: () => scene.set(first()) },
  ];
  return (
    <Desk>
      <DeskBar clear title={say("窗口切换器", "Window switcher")} />
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingBottom: 28, gap: 26 }}>
          <Half
            title={say("按住快捷键，切换窗口", "Hold the shortcut, switch windows")}
            note={mod() === "⌘"
              ? say("按住 ⌘ 再按 Tab，松开即可切换，现在就可以试用。输入密码时会改用系统自带的切换器。", "Hold ⌘, press Tab, and let go to switch. Try it now. While you’re typing a password, the system’s own switcher appears instead.")
              : mac ? say("按住 ⌥ 再按 Tab，松开即可切换，现在就可以试用。输入密码时也能切换。", "Hold ⌥, press Tab, and let go to switch. Try it now. It works while you’re typing a password too.") : say("按住 Alt 再按 Tab，松开即可切换，代替系统自带的切换器。如果最前面的窗口以管理员身份运行，仍会显示系统自带的切换器。", "Hold Alt, press Tab, and let go to switch, instead of using the system’s own switcher. When the window in front runs as administrator, the system’s switcher still appears.")}
            on={on()} label={say("用快捷键切换窗口", "Switch windows with a shortcut")} change={(next) => void saveSetting("on", next)}
            picture={
              <View style={{ flex: 1 }}>
                <If when={many() === "5"} else={<Crowd many={many()} pictures={pictures() !== false} />}><Overlay scene={scene()} pictures={pictures() !== false} pick={(chosen) => scene.set({ ...scene(), chosen, note: "" })} /></If>
                <View style={{ paddingBottom: 14, gap: 10, flexDirection: "row", alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ fontSize: 12, color: page().sub }}>{say("窗口较多时自动缩小", "Gets smaller as you open more windows")}</Text>
                  <Segments label={say("窗口数量", "Number of windows")} value={many()} options={(Object.keys(MANY) as Many[]).map((value) => ({ value, title: value }))} onChange={many.set} />
                </View>
              </View>
            }
          >
            <If when={mac}><View style={{ alignItems: "flex-start" }}>
              <Segments label={say("快捷键", "Shortcut")} value={String(setting("key") ?? "alt")} options={[{ value: "alt", title: "⌥ Tab" }, { value: "cmd", title: say("⌘ Tab，代替系统自带的", "⌘ Tab, instead of the system’s") }]} onChange={(next) => void saveSetting("key", next)} />
            </View></If>
            <View style={{ marginHorizontal: -8 }}>
              <Each of={KEYS} key="index">
                {(one) => (
                  <View role="button" accessibilityLabel={`${one().keys()} ${one().does()}`} onPress={() => { many.set("5"); one().run(); }} hoverStyle={{ backgroundColor: page().selected }} style={{ minHeight: 28, paddingHorizontal: 8, paddingVertical: 3, gap: 10, borderRadius: 8, flexDirection: "row", alignItems: "center" }}>
                    <View style={{ width: 52, height: 21, borderRadius: 5, alignItems: "center", justifyContent: "center", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.16)}, 0 1.5px 0 ${fade(page().text, 0.2)}` }}><Text style={{ fontSize: 11, fontWeight: 600, color: page().text }}>{one().keys()}</Text></View>
                    <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: page().text }}>{one().does()}</Text>
                  </View>
                )}
              </Each>
            </View>
          </Half>
          <View style={{ paddingHorizontal: 18, paddingVertical: 4, borderRadius: 16, backgroundColor: page().water }}>
            <SettingRow title={say("包括其他桌面和全屏的窗口", "Include other desktops and full-screen windows")} note={say("这类窗口的右下角有小图标。选择后，系统会切换到窗口所在的桌面。需要先切换到窗口才能关闭。", "These windows have a small icon in the lower right. Choosing one takes you to its desktop. Switch to the window before closing it.")}>
              <Toggle bare label={say("包括其他桌面和全屏的窗口", "Include other desktops and full-screen windows")} value={setting("away") !== false} onChange={(next) => void saveSetting("away", next)} />
            </SettingRow>
            <View style={{ height: 1, backgroundColor: page().shore }} />
            <If when={mac}><View><SettingRow title={say("包括没有窗口的应用", "Include apps with no windows")} note={say("已打开但窗口都已关闭的应用排在最后。选择后与点击程序坞图标一样，会打开新窗口。", "Apps still open after their windows were closed. They come last, and choosing one opens a new window, just like clicking it in the Dock.")}>
              <Toggle bare label={say("包括没有窗口的应用", "Include apps with no windows")} value={setting("bare") !== false} onChange={(next) => void saveSetting("bare", next)} />
            </SettingRow>
            <View style={{ height: 1, backgroundColor: page().shore }} /></View></If>
            <SettingRow title={say("鼠标指向时选中", "Select by pointing")} note={say("仅在鼠标移动时生效。关闭后需要点击才会选中。", "Works only after the pointer moves. When off, click to select.")}>
              <Toggle bare label={say("鼠标指向时选中", "Select by pointing")} value={setting("point") !== false} onChange={(next) => void saveSetting("point", next)} />
            </SettingRow>
          </View>
          <If when={mac}><Half
            title={say("程序坞预览", "Dock previews")}
            note={say("将鼠标停在程序坞图标上，会列出该应用的窗口。点击即可切换。", "Rest the pointer on a Dock icon to see its windows. Click one to switch to it.")}
            on={dock()} label={say("程序坞预览", "Dock previews")} change={(next) => void saveSetting("dock", next)}
            picture={<Peek pictures={pictures() !== false} />}
          >
            <Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{say("点击左上角的叉号或用鼠标中键点击可关闭窗口。鼠标移向预览时，预览不会消失。关闭此功能后不运行任何程序。", "Click the cross in the top left corner, or middle-click, to close a window. Previews stay open while you move toward them. Nothing runs while this is off.")}</Text>
          </Half></If>
          <If when={mac}><View style={{ paddingHorizontal: 18, paddingVertical: 4, borderRadius: 16, backgroundColor: page().water }}>
            <SettingRow title={say("再次点击图标时隐藏应用", "Click the icon again to hide the app")} note={say("应用已在最前面时，点击程序坞图标会隐藏应用，再次点击会重新显示。无需打开预览。", "When an app is already in front, clicking its Dock icon hides it. Click once more to bring it back. Works without previews.")}>
              <Toggle bare label={say("再次点击图标时隐藏应用", "Click the icon again to hide the app")} value={setting("again") === true} onChange={(next) => void saveSetting("again", next)} />
            </SettingRow>
          </View></If>
          <Yielding />
          <View style={{ gap: 18, flexDirection: "row", alignItems: "flex-start" }}>
            <View style={{ flex: 1, gap: 9 }}>
              <Text role="header" style={{ fontSize: 15, fontWeight: 600, color: page().text }}>{say("排除的应用", "Excluded apps")}</Text>
              <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{mac ? say("不列出这些应用的窗口，也不在程序坞上预览", "Their windows are never listed or previewed") : say("不列出这些应用的窗口", "Their windows are never listed")}</Text>
              <AppsSetting id="ignore" label={say("排除的应用", "Excluded apps")} />
            </View>
            <View style={{ flex: 1, gap: 9, alignItems: "flex-start" }}>
              <Text role="header" style={{ fontSize: 15, fontWeight: 600, color: page().text }}>{say("窗口缩略图", "Window thumbnails")}</Text>
              <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{pictures() === false ? say("目前只显示图标和标题。要显示窗口内容，需要允许 Atlas 录屏。缩略图只保存在内存里，关闭后立即清除。", "You see only icons and titles for now. To show what’s inside each window, allow Atlas to record the screen. Thumbnails stay in memory and are cleared when the switcher closes.") : say("已可显示窗口内容。缩略图只保存在内存里，关闭后立即清除。", "You can see what’s inside each window. Thumbnails stay in memory and are cleared when the switcher closes.")}</Text>
              <If when={pictures() === false}><Act title={say("允许录屏…", "Allow screen recording…")} onPress={() => perform(askPictures)} /></If>
            </View>
          </View>
        </View>
      </Scroll>
    </Desk>
  );
}

/** 全屏时让出按键的应用。装了的排出来，没装的收着：一长串没见过的名字，多数人用不上。 */
function Yielding() {
  const ids = () => setting<string[] | undefined>("yield") ?? [];
  const known = resource(() => ids().join(), () => call<Chosen[]>("settings.apps", { id: "yield" }).catch(() => []));
  const all = () => split(ids(), known() ?? []);
  const open = signal(false);
  const add = () => call("settings.addApps", { id: "yield" }).catch((error: unknown) => console.warn(String(error)));
  const chip = { height: 30, paddingHorizontal: 11, gap: 6, borderRadius: 9, flexDirection: "row", alignItems: "center" } as const;
  return (
    <View style={{ gap: 9 }}>
      <Text role="header" style={{ fontSize: 15, fontWeight: 600, color: page().text }}>{say("全屏时保留快捷键的应用", "Apps that keep the shortcut in full screen")}</Text>
      <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("远程桌面和虚拟机全屏时，快捷键交由其中的系统处理，用于切换该系统的窗口。非全屏时照常工作。", "When a remote desktop or virtual machine is full screen, the shortcut goes to the system inside it. Otherwise it works as usual.")}</Text>
      <View role="group" accessibilityLabel={say("全屏时保留快捷键的应用", "Apps that keep the shortcut in full screen")} style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
        <Each of={[...all().here, ...(open() ? all().missing : [])]} key={(app) => app.id}>
          {(app) => (
            <View style={{ ...chip, paddingLeft: 7, paddingRight: 4, backgroundColor: page().selected }}>
              <If when={app().icon} else={<Symbol name="app.dashed" size={14} />}>{(icon) => <Image src={icon()} style={{ width: 18, height: 18 }} />}</If>
              <Text style={{ maxWidth: 200, fontSize: 12, numberOfLines: 1, color: page().text }}>{app().name}</Text>
              <View role="button" accessibilityLabel={say(`移除 ${app().name}`, `Remove ${app().name}`)} onPress={() => void saveSetting("yield", ids().filter((id) => id !== app().id))} hoverStyle={{ backgroundColor: page().shore }} style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" }}><Symbol name="xmark" size={8} color={page().sub} /></View>
            </View>
          )}
        </Each>
        <If when={known() && all().missing.length}>
          <View role="button" accessibilityState={{ expanded: open() }} onPress={() => open.set(!open())} hoverStyle={{ backgroundColor: page().shore }} style={{ ...chip, backgroundColor: page().selected }}>
            <Text style={{ fontSize: 12, color: page().text }}>{open() ? say("隐藏未安装的应用", "Hide apps not installed") : say(`还有 ${all().missing.length} 个常见应用，安装后自动生效`, `${all().missing.length} more common ${all().missing.length === 1 ? "app" : "apps"}, included once installed`)}</Text>
            <Symbol name={open() ? "chevron.up" : "chevron.down"} size={9} />
          </View>
        </If>
        <View role="button" accessibilityLabel={say("添加全屏时保留快捷键的应用", "Add apps that keep the shortcut")} onPress={() => void add()} hoverStyle={{ backgroundColor: page().shore }} style={{ ...chip, borderWidth: 1, borderStyle: "dashed", borderColor: fade(page().sub, 0.5) }}>
          <Symbol name="plus" size={10} color={page().text} />
          <Text style={{ fontSize: 12, color: page().text }}>{say("添加应用…", "Add apps…")}</Text>
        </View>
      </View>
    </View>
  );
}

/** 一半：左边是画，右边是开关和说明。关着时画淡下去。 */
function Half(props: { title: string; note: string; label: string; on: boolean; change: (on: boolean) => void; picture: JSX.Element; children?: JSX.Element }) {
  return (
    <View style={{ gap: 26, flexDirection: "row", alignItems: "stretch" }}>
      <View style={{ flex: 1, minHeight: 236, borderRadius: 16, overflow: "hidden", backgroundColor: page().shore }}>
        <View style={{ flex: 1, opacity: props.on ? 1 : 0.38 }}>{props.picture}</View>
      </View>
      <View style={{ width: 320, paddingVertical: 4, gap: 12 }}>
        <View style={{ gap: 12, flexDirection: "row", alignItems: "center" }}>
          <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{props.title}</Text>
          <Toggle bare label={props.label} value={props.on} onChange={props.change} />
        </View>
        <Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{props.note}</Text>
        {props.children}
      </View>
    </View>
  );
}

function Icon(props: { symbol: string; size: number }) {
  return <View style={{ width: props.size, height: props.size, borderRadius: props.size * 0.24, alignItems: "center", justifyContent: "center", backgroundColor: accent() }}><Symbol name={props.symbol} size={props.size * 0.56} color={inkOn(accent())} /></View>;
}
/** 真的那一排长什么样，就画成什么样。 */
function Mini(props: { card: Card; chosen: boolean; pictures: boolean; cross?: boolean; pick?: () => void }) {
  return (
    <View role={props.pick ? "button" : undefined} accessibilityLabel={props.pick ? `${props.card.app()} ${props.card.title()}` : undefined} onPress={props.pick} style={{ flex: 1, maxWidth: 128, padding: 7, gap: 7, borderRadius: 9, backgroundColor: props.chosen ? page().selected : "transparent", boxShadow: props.chosen ? `inset 0 0 0 1.5px ${accent()}` : "none" }}>
      <View style={{ height: 66, alignItems: "center", justifyContent: "center" }}>
        <If when={props.pictures} else={<Icon symbol={props.card.symbol} size={38} />}>
          <View style={{ width: "100%", height: 66, borderRadius: 5, overflow: "hidden", backgroundColor: page().panel, boxShadow: `0 0 0 0.5px ${fade(page().text, 0.3)}, 0 2px 6px rgba(0, 0, 0, 0.14)` }}>
            <View style={{ height: 10, paddingHorizontal: 4, gap: 2.5, flexDirection: "row", alignItems: "center", backgroundColor: fade(page().text, 0.07) }}><Each of={[1, 2, 3]}>{() => <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: fade(page().text, 0.3) }} />}</Each></View>
            <View style={{ padding: 7, gap: 5 }}>
              <View style={{ width: "46%", height: 5, borderRadius: 2.5, backgroundColor: fade(accent(), 0.8) }} />
              <Each of={["88%", "74%", "82%"] as const} key="index">{(width) => <View style={{ width: width(), height: 3.5, borderRadius: 2, backgroundColor: fade(page().text, 0.18) }} />}</Each>
            </View>
          </View>
        </If>
      </View>
      <View style={{ gap: 5, flexDirection: "row", alignItems: "center" }}>
        <Icon symbol={props.card.symbol} size={15} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 11, lineHeight: 14, numberOfLines: 1, fontWeight: 500, color: page().text }}>{props.card.title()}</Text>
          <Text style={{ fontSize: 10, lineHeight: 13, numberOfLines: 1, color: page().sub }}>{props.card.app()}</Text>
        </View>
        <If when={props.card.mark}>{(name) => <Symbol name={name()} size={9} />}</If>
      </View>
      <If when={props.cross}><View style={{ position: "absolute", left: 1, top: 1, width: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0, 0, 0, 0.66)" }}><Symbol name="xmark" size={8} color="#FFFFFF" /></View></If>
    </View>
  );
}
const GLASS = { borderRadius: 16, boxShadow: "0 12px 32px rgba(0, 0, 0, 0.2)" } as const;

function Overlay(props: { scene: Scene; pictures: boolean; pick: (at: number) => void }) {
  return (
    <View style={{ flex: 1, paddingHorizontal: 24, alignItems: "center", justifyContent: "center" }}>
      <View testID="overlay" style={{ ...GLASS, minWidth: 330, maxWidth: "100%", padding: 10, gap: 8, backgroundColor: page().water }}>
        <View style={{ gap: 5, flexDirection: "row", justifyContent: "center" }}>
          <Each of={props.scene.cards} key="index">{(card, i) => <View style={{ width: 118, flexShrink: 1, minWidth: 0 }}><Mini card={card()} chosen={i() === props.scene.chosen} pictures={props.pictures} cross={i() === props.scene.chosen} pick={() => props.pick(i())} /></View>}</Each>
        </View>
        <Text style={{ fontSize: 12, textAlign: "center", numberOfLines: 1, color: page().text }}>{props.scene.note || hint()}</Text>
      </View>
    </View>
  );
}
/** 二十个是小图，六十个是一列字加一张大预览。画里只画个意思，字用灰条代替。 */
function Crowd(props: { many: Many; pictures: boolean }) {
  const bar = (width: number | `${number}%`, height: number, color: string) => <View style={{ width, height, borderRadius: height / 2, backgroundColor: color }} />;
  const grey = () => fade(page().text, 0.2);
  const Thumb = (one: { n: number }) => (
    <View style={{ width: 46, padding: 3, gap: 4, borderRadius: 6, backgroundColor: one.n === 6 ? page().selected : "transparent", boxShadow: one.n === 6 ? `inset 0 0 0 1.5px ${accent()}` : "none" }}>
      <View style={{ height: 25, alignItems: "center", justifyContent: "center" }}>
        <If when={props.pictures} else={<Icon symbol={CARDS[one.n % 4]!.symbol} size={18} />}><View style={{ width: "100%", height: 25, padding: 4, gap: 3, borderRadius: 3, backgroundColor: page().panel, boxShadow: `0 0 0 0.5px ${fade(page().text, 0.3)}` }}>{bar("50%", 3, fade(accent(), 0.8))}{bar("85%", 2, grey())}{bar("70%", 2, grey())}</View></If>
      </View>
      <View style={{ gap: 3, flexDirection: "row", alignItems: "center" }}>{bar(6, 6, accent())}{bar(24, 3, grey())}</View>
    </View>
  );
  return (
    <View testID="crowd" style={{ flex: 1, paddingHorizontal: 24, alignItems: "center", justifyContent: "center" }}>
      <If when={props.many === "20"} else={
        <View style={{ ...GLASS, width: 380, height: 210, padding: 12, gap: 14, flexDirection: "row", backgroundColor: page().water }}>
          <View style={{ width: 150, gap: 5, overflow: "hidden" }}>
            <Each of={[0, 1, 2]}>{(group) => <>
              <View style={{ height: 15, gap: 6, flexDirection: "row", alignItems: "center" }}><Icon symbol={CARDS[[0, 1, 3][group()]!]!.symbol} size={13} /><Text style={{ fontSize: 10, fontWeight: 600, color: page().sub }}>{CARDS[[0, 1, 3][group()]!]!.app()}</Text></View>
              <Each of={[0, 1, 2]}>{(n) => <View style={{ height: 13, paddingLeft: 19, borderRadius: 4, justifyContent: "center", backgroundColor: group() === 1 && n() === 1 ? page().selected : "transparent", boxShadow: group() === 1 && n() === 1 ? `inset 0 0 0 1.5px ${accent()}` : "none" }}>{bar([96, 72, 84][(n() + group()) % 3]!, 3.5, fade(page().text, 0.32))}</View>}</Each>
            </>}</Each>
          </View>
          <View style={{ flex: 1, gap: 10, alignItems: "center", justifyContent: "center" }}>
            <If when={props.pictures} else={<Icon symbol="note.text" size={56} />}><View style={{ width: "100%", height: 118, padding: 12, gap: 8, borderRadius: 6, backgroundColor: page().panel, boxShadow: `0 0 0 0.5px ${fade(page().text, 0.3)}, 0 2px 6px rgba(0, 0, 0, 0.14)` }}>{bar("46%", 7, fade(accent(), 0.8))}{bar("88%", 4, grey())}{bar("74%", 4, grey())}{bar("82%", 4, grey())}{bar("60%", 4, grey())}</View></If>
            <Text style={{ fontSize: 11, fontWeight: 600, color: page().text }}>{NOTES.title()}</Text>
          </View>
        </View>
      }>
        <View style={{ ...GLASS, width: 380, padding: 12, gap: 4, flexDirection: "row", flexWrap: "wrap", backgroundColor: page().water }}><Each of={Array.from({ length: 20 }, (_, n) => n)}>{(n) => <Thumb n={n()} />}</Each></View>
      </If>
    </View>
  );
}
function Peek(props: { pictures: boolean }) {
  return (
    <View style={{ flex: 1, paddingTop: 18, alignItems: "center", justifyContent: "flex-end" }}>
      <View style={{ ...GLASS, padding: 8, gap: 5, flexDirection: "row", backgroundColor: page().water }}>
        <View style={{ width: 118 }}><Mini card={CARDS[1]!} chosen pictures={props.pictures} cross /></View>
        <View style={{ width: 118 }}><Mini card={CARDS[2]!} chosen={false} pictures={props.pictures} /></View>
      </View>
      <View style={{ marginTop: 12, marginBottom: 12, padding: 7, gap: 9, borderRadius: 15, flexDirection: "row", backgroundColor: fade(page().text, 0.1) }}>
        <Each of={["safari", "envelope", "note.text", "calendar", "music.note"]}>{(symbol) => <View style={{ opacity: symbol() === "note.text" ? 1 : 0.5 }}><Icon symbol={symbol()} size={36} /></View>}</Each>
        <View style={{ position: "absolute", left: 7 + 2 * 45 + 20, top: 24 }}><Symbol name="cursorarrow" size={20} color={page().text} /></View>
      </View>
    </View>
  );
}
