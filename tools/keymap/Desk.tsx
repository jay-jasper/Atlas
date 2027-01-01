// 键盘自己的窗口：上面画一整块键盘，改过的都标在键上，点一个键就给它选应用；下面是大写锁定和换快捷键。
import { accent, Act, AppsSetting, Choices, Desk as Frame, DeskBar, fade, inkOn, page, perform, say, saveSetting, Segments, setting, SettingRow, Shortcuts, Symbol, TextField, toast, Toggle } from "atlas-sdk";
import { Image, type JSX, platform, resource, Scroll, signal, Text, View } from "nsh";
import { windowState } from "nsh/desktop";
import { type Chosen, follow, missing, Picker, RunRow } from "../mouse/commands";
import { appList, appName } from "../shared/appList";
import { parseKeys, showKeys } from "../shared/keys";
import { appOf, echo, finder, fnRound, guards, readFn, runs, setFn, swaps } from "./keys";

/** 写在键上的字，和占几格宽。`code` 能配应用。 */
interface Key { cap: string; wide: number; code?: number }
const plain = (text: string): Key[] => text.split(" ").map((cap) => ({ cap, wide: 1, code: parseKeys(cap)!.key }));
const hard = (cap: string, wide: number): Key => ({ cap, wide });
const mac = platform.os !== "windows";
const CAPS = "⇪";
const ROWS: Key[][] = [
  [...plain("` 1 2 3 4 5 6 7 8 9 0 - ="), hard("⌫", 1.5)],
  [hard("⇥", 1.5), ...plain("Q W E R T Y U I O P [ ] \\")],
  [hard(CAPS, 1.8), ...plain("A S D F G H J K L ; '"), hard("↩", 1.8)],
  [hard("⇧", 2.4), ...plain("Z X C V B N M , . /"), hard("⇧", 2.4)],
  [...(mac ? [hard("fn", 1), hard("⌃", 1), hard("⌥", 1), hard("⌘", 1.3), hard("", 5.4), hard("⌘", 1.3), hard("⌥", 1)] : [hard("Ctrl", 1.3), hard("Win", 1.1), hard("Alt", 1.1), hard("", 6), hard("Alt", 1.1), hard("Ctrl", 1.4)]), hard("←", 0.9), hard("↑↓", 0.9), hard("→", 0.9)],
];
const MEDIA = ["sun.min", "sun.max", "rectangle.3.group", "magnifyingglass", "mic", "moon", "backward.fill", "playpause.fill", "forward.fill", "speaker.slash.fill", "speaker.wave.1.fill", "speaker.wave.3.fill"];

const on = () => setting("on") === true;
const caps = () => setting("caps") !== false;
const kept = (id: "quit" | "close") => String(setting(id) ?? "off");
const hyper = () => caps() && setting("hold") !== "control";

export function Desk() {
  const chosen = signal<number | null>(null);
  const part = signal<"keys" | "safe" | "finder">("keys");
  const picking = signal<number | null>(null);
  follow(() => picking() !== null || Object.values(runs()).some(Boolean));
  // 在系统设置里改了再回来，马上看得到
  const fn = resource(() => `${windowState()?.focused} ${fnRound()}`, () => (mac ? readFn().catch(() => null) : null));
  return (
    <View style={{ flex: 1 }}>
    <Frame>
      <DeskBar clear title={say("键盘", "Keyboard")} note={on() || guards() || echo() ? say("按 ⌃⌥⌘⎋ 可随时全部停用", "Press ⌃⌥⌘⎋ to turn everything off") : finder().cut || finder().rename ? say("仅当访达在最前面时监听键盘", "Listening only while Finder is in front") : say("全部关闭，未监听键盘", "Everything is off. The keyboard isn’t monitored.")}>
        <Text style={{ fontSize: 13, color: page().text }}>{say("按键映射", "Key remapping")}</Text>
        <Toggle bare label={say("按键映射", "Key remapping")} value={on()} onChange={(next) => void saveSetting("on", next)} />
      </DeskBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 4, paddingBottom: 28, gap: 24 }}>
          <View style={{ gap: 12 }}>
            <If when={mac}><View style={{ minHeight: 28, gap: 12, flexDirection: "row", alignItems: "center" }}>
              <Text style={{ flex: 1, fontSize: 13, color: page().sub }}>{fn() === null || fn() === undefined ? say("顶部一排", "Top row") : fn() ? say("顶部一排是 F1 到 F12，按住 fn 可调节亮度和音量", "The top row is F1 to F12. Hold fn for brightness and volume.") : say("顶部一排用于调节亮度和音量，按住 fn 时是 F1 到 F12", "The top row controls brightness and volume. Hold fn for F1 to F12.")}</Text>
              <Segments label={say("顶部一排的功能", "What the top row does")} value={fn() === true ? "fn" : fn() === false ? "media" : ""} options={[{ value: "media", title: say("亮度和音量", "Brightness and volume") }, { value: "fn", title: say("F1 到 F12", "F1 to F12") }]} onChange={(next) => void perform(() => setFn(next === "fn"))} />
            </View></If>
            <Board fn={!mac || fn() === true} chosen={chosen()} pick={(code) => { chosen.set(chosen() === code ? null : code); part.set("keys"); }} />
          </View>
          <View style={{ gap: 14 }}>
            <View style={{ flexDirection: "row" }}>
              <Segments label={say("设置类别", "Settings category")} value={part()} options={[{ value: "keys", title: say("更改按键", "Remap keys") }, { value: "safe", title: say("防误按与过滤", "Guard and filter") }, ...(mac ? [{ value: "finder" as const, title: say("访达按键", "Finder keys") }] : [])]} onChange={(next) => part.set(next)} />
            </View>
            <View style={{ gap: 32, flexDirection: "row", alignItems: "flex-start" }}>
              <If when={part() === "keys"} else={<If when={part() === "safe"} else={<Finder />}><Guard /><Echoes /></If>}>
                <CapsLock chosen={chosen()} choose={() => picking.set(chosen())} />
                <Swaps />
              </If>
            </View>
          </View>
        </View>
      </Scroll>
    </Frame>
    <If when={picking() !== null}><Picker title={say(`按住大写锁定再按 ${letterOf(picking())} 时运行的命令`, `Command for Caps Lock with ${letterOf(picking())}`)} now={runs()[String(picking())]?.command} pick={(one) => setRun(picking()!, one)} close={() => picking.set(null)} /></If>
    </View>
  );
}

const letterOf = (code: number | null) => (code === null ? "" : showKeys({ key: code, flags: 0 }));
const without = <T,>(all: Record<string, T>, code: number) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== String(code)));
/** 一个键只做一件事：选了命令就不再打开应用，反过来也是。 */
async function setRun(code: number, one: Chosen | null): Promise<void> {
  await runs.set({ ...runs(), [code]: one });
  if (appOf()[code]) await appOf.set(without(appOf(), code));
}
async function setApp(code: number, id: string): Promise<void> {
  const rest = without(appOf(), code);
  await appOf.set(id ? { ...rest, [code]: id } : rest);
  if (code in runs()) await runs.set(without(runs(), code));
}

const Row = (props: { children?: JSX.Element }) => <View style={{ gap: 5, flexDirection: "row" }}>{props.children}</View>;
const face = () => ({ borderRadius: 7, alignItems: "center", justifyContent: "center", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.1)}, 0 1.5px 0 ${fade(page().text, 0.16)}` }) as const;

function Board(props: { fn: boolean; chosen: number | null; pick: (code: number) => void }) {
  return (
    <View testID="board" style={{ padding: 12, gap: 5, borderRadius: 16, backgroundColor: page().shore }}>
      <Row>
        <View style={{ ...face(), height: 28, flexGrow: 1.5, flexBasis: 0 }}><Text style={{ fontSize: 11, color: page().sub }}>esc</Text></View>
        <Each of={MEDIA} key="index">
          {(symbol, i) => (
            <View style={{ ...face(), height: 28, flexGrow: 1, flexBasis: 0 }}>
              <If when={props.fn} else={<Symbol name={symbol()} size={12} color={page().text} />}><Text style={{ fontSize: 11, fontWeight: 600, color: page().text }}>{`F${i() + 1}`}</Text></If>
            </View>
          )}
        </Each>
      </Row>
      <Each of={ROWS} key="index">{(row) => <Row><Each of={row()} key="index">{(key) => <Cap one={key()} chosen={props.chosen === key().code && key().code !== undefined} pick={props.pick} />}</Each></Row>}</Each>
    </View>
  );
}
function Cap(props: { one: Key; chosen: boolean; pick: (code: number) => void }) {
  const { cap, wide, code } = props.one;
  const size = { height: 46, flexGrow: wide, flexBasis: 0, minWidth: 0 } as const;
  if (cap === CAPS) {
    const lit = () => on() && caps();
    const ink = () => (lit() ? inkOn(accent()) : page().sub);
    const holds = () => (!caps() ? say("大写锁定", "Caps Lock") : hyper() ? say("超级键", "Hyper") : mac ? "Control" : "Ctrl");
    return <View accessible accessibilityLabel={say(`大写锁定键，当作${holds()}`, `Caps Lock, acts as ${holds()}`)} style={{ ...face(), ...size, backgroundColor: lit() ? accent() : page().water }}><Text style={{ fontSize: 13, lineHeight: 16, color: ink() }}>{CAPS}</Text><Text style={{ fontSize: 11, numberOfLines: 1, color: ink() }}>{holds()}</Text></View>;
  }
  if (code === undefined) return <View style={{ ...face(), ...size }}><Text style={{ fontSize: 13, color: page().sub }}>{cap}</Text></View>;
  const app = () => (hyper() ? appOf()[code] : undefined);
  const run = () => hyper() && code in runs();
  const swapped = () => swaps().some((s) => s.from.key === code);
  const safe = () => (mac && cap === "Q" && kept("quit") !== "off") || (cap === "W" && kept("close") !== "off");
  return (
    <View
      role="button"
      accessibilityLabel={run() ? say(`${cap}，运行${runs()[code]?.title ?? "命令（未选择）"}`, `${cap}, runs ${runs()[code]?.title ?? "a command (not chosen)"}`) : app() ? say(`${cap}，打开${appName(app()!)}`, `${cap}, opens ${appName(app()!)}`) : cap}
      disabled={!hyper()}
      onPress={() => props.pick(code)}
      hoverStyle={{ backgroundColor: page().selected }}
      style={{ ...face(), ...size, ...(props.chosen ? { boxShadow: `0 0 0 2px ${accent()}` } : {}) }}
    >
      <If when={run()}>
        <View style={{ alignItems: "center", gap: 1, opacity: on() && runs()[code] ? 1 : 0.45 }}>
          <View style={{ width: 22, height: 22, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: missing(runs()[code]) ? page().selected : accent() }}><Symbol name={missing(runs()[code]) ? "exclamationmark.triangle.fill" : "command"} size={12} color={missing(runs()[code]) ? page().text : inkOn(accent())} /></View>
          <Text style={{ fontSize: 11, lineHeight: 12, fontWeight: 600, color: page().text }}>{cap}</Text>
        </View>
      </If>
      <If when={run() ? undefined : app()} else={<If when={!run()}><Text style={{ fontSize: 14, color: page().text }}>{cap}</Text></If>}>
        {(id) => (
          <View style={{ alignItems: "center", gap: 1, opacity: on() ? 1 : 0.45 }}>
            <AppIcon id={id()} size={22} />
            <Text style={{ fontSize: 11, lineHeight: 12, fontWeight: 600, color: page().text }}>{cap}</Text>
          </View>
        )}
      </If>
      <If when={safe()}><View style={{ position: "absolute", left: 5, top: 5 }}><Symbol name="lock.fill" size={9} color={accent()} /></View></If>
      <If when={swapped()}><View style={{ position: "absolute", right: 5, top: 5, width: 6, height: 6, borderRadius: 3, backgroundColor: on() ? accent() : page().sub }} /></If>
    </View>
  );
}
const AppIcon = (props: { id: string; size: number }) => (
  <If when={appList().find((a) => a.id === props.id)?.icon} else={<Symbol name="app.dashed" size={props.size - 6} color={page().text} />}>{(icon) => <Image src={icon()} style={{ width: props.size, height: props.size }} />}</If>
);
const Chip = (props: { children: string }) => <View style={{ ...face(), minWidth: 30, height: 24, paddingHorizontal: 8 }}><Text style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.children}</Text></View>;
const Head = (props: { children: string }) => <Text role="header" style={{ minHeight: 26, fontSize: 15, fontWeight: 600, color: page().text }}>{props.children}</Text>;

const RUN = "run:";
function CapsLock(props: { chosen: number | null; choose: () => void }) {
  const letter = () => letterOf(props.chosen);
  const run = () => props.chosen !== null && props.chosen in runs();
  const open = (id: string) => {
    if (id !== RUN) return void perform(() => setApp(props.chosen!, id));
    void perform(() => setRun(props.chosen!, null));
    props.choose();
  };
  return (
    <View style={{ flex: 1 }}>
      <Head>{say("大写锁定键", "Caps Lock")}</Head>
      <SettingRow title={say("更改大写锁定键", "Change Caps Lock")}><Toggle bare label={say("更改大写锁定键", "Change Caps Lock")} value={caps()} onChange={(next) => void saveSetting("caps", next)} /></SettingRow>
      <If when={caps()}>
        <SettingRow title={say("单独按一下", "Tapped alone")}>
          <Choices label={say("单独按一下", "Tapped alone")} value={String(setting("tap") ?? "caps")} options={[{ value: "caps", title: say("大写锁定", "Caps Lock") }, { value: "source", title: say("切换输入法", "Next input source") }, { value: "esc", title: "Esc" }, { value: "none", title: say("无操作", "No action") }]} onChange={(next) => void saveSetting("tap", next)} />
        </SettingRow>
        <SettingRow title={say("按住时当作", "While held")}>
          <Segments label={say("按住时当作", "While held")} value={hyper() ? "hyper" : "control"} options={[{ value: "hyper", title: say("超级键 ⌃⌥⇧⌘", "Hyper ⌃⌥⇧⌘") }, { value: "control", title: mac ? "⌃ Control" : "Ctrl" }]} onChange={(next) => void saveSetting("hold", next)} />
        </SettingRow>
      </If>
      <If when={hyper()}>
        <View style={{ minHeight: 44, paddingVertical: 9, gap: 9, flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
          <If when={props.chosen !== null} else={<Text style={{ flex: 1, fontSize: 12, lineHeight: 18, color: page().sub }}>{say("点击键盘上的一个键，选择按住大写锁定再按这个键时要打开的应用或运行的命令", "Click a key above to choose the app it opens or the command it runs while you hold Caps Lock")}</Text>}>
            <Text style={{ fontSize: 13, color: page().text }}>{say("按住大写锁定，再按", "Hold Caps Lock and press")}</Text>
            <Chip>{letter()}</Chip>
            <Choices label={say(`按 ${letter()} 时`, `When you press ${letter()}`)} value={run() ? RUN : appOf()[String(props.chosen)] ?? ""} options={[{ value: "", title: say("无操作", "No action") }, { value: RUN, title: say("运行命令", "Run a command") }, ...appList().map((a) => ({ value: a.id, title: a.name }))]} onChange={open} />
          </If>
        </View>
        <If when={run()}><RunRow title={say(`${letter()} 运行的命令`, `Command for ${letter()}`)} one={runs()[String(props.chosen)]} choose={props.choose} /></If>
      </If>
      <Shortcuts only={mac ? ["toggle", "fn"] : ["toggle"]} />
    </View>
  );
}

/** ⌘Q、⌘W 防误按。和按键映射分开开，只用这一样也行。 */
function Guard() {
  const where = () => String(setting("keepIn") ?? "all");
  const line = (id: "quit" | "close", title: string, note: string) => (
    <SettingRow title={title} note={note}>
      <Segments label={title} value={kept(id)} options={[{ value: "off", title: say("关", "Off") }, { value: "hold", title: say("长按", "Hold") }, { value: "twice", title: say("按两次", "Twice") }]} onChange={(next) => void saveSetting(id, next)} />
    </SettingRow>
  );
  return (
    <View style={{ flex: 1 }}>
      <Head>{say("防误按", "Accidental presses")}</Head>
      {line("quit", mac ? say("⌘Q 退出应用", "⌘Q quits an app") : say("Alt+F4 关闭应用", "Alt+F4 closes an app"), say("长按约一秒后退出", "Hold for about a second to quit"))}
      {line("close", say("⌘W 关闭窗口", "⌘W closes a window"), say("也包括浏览器标签页", "Includes browser tabs"))}
      <If when={guards()}>
        <SettingRow title={say("适用于", "Applies to")}>
          <Segments label={say("适用于", "Applies to")} value={where()} options={[{ value: "all", title: say("所有", "All") }, { value: "only", title: say("仅限所选", "Only selected") }, { value: "except", title: say("所选除外", "Except selected") }]} onChange={(next) => void saveSetting("keepIn", next)} />
        </SettingRow>
        <If when={where() !== "all"}><View style={{ paddingVertical: 9 }}><AppsSetting id="keepApps" label={say("防误按的应用列表", "Apps for the guard")} /></View></If>
      </If>
    </View>
  );
}
/** 旧键盘按一下出两个字。 */
function Echoes() {
  return (
    <View style={{ flex: 1 }}>
      <Head>{say("旧键盘", "Old keyboards")}</Head>
      <SettingRow title={say("过滤重复的字", "Filter repeated letters")} note={say("按一下输入两个字时打开。仍有重复时，请选更强的一档。", "Turn on if a key types twice. Choose a stronger level if it still repeats.")}>
        <Segments label={say("过滤重复的字", "Filter repeated letters")} value={String(echo())} options={[{ value: "0", title: say("关", "Off") }, { value: "30", title: say("弱", "Light") }, { value: "50", title: say("中", "Medium") }, { value: "80", title: say("强", "Strong") }]} onChange={(next) => void saveSetting("echo", next)} />
      </SettingRow>
      <Text style={{ paddingTop: 9, fontSize: 12, lineHeight: 18, color: page().sub }}>{say("本页的功能无需打开按键映射", "Everything here works without key remapping")}</Text>
    </View>
  );
}

/** 用惯了 Windows 的人要的两样，只在访达最前时管用。 */
function Finder() {
  return (
    <View style={{ flex: 1, maxWidth: 480 }}>
      <Head>{say("访达按键", "Finder keys")}</Head>
      <SettingRow title={say("用 ⌘X 剪切、⌘V 移动文件", "Use ⌘X to cut and ⌘V to move files")} note={say("文件由访达移动，移错了可按 ⌘Z 撤销", "Finder moves the files, so you can undo with ⌘Z")}><Toggle bare label={say("用 ⌘X 剪切、⌘V 移动文件", "Use ⌘X to cut and ⌘V to move files")} value={finder().cut} onChange={(next) => void saveSetting("cut", next)} /></SettingRow>
      <SettingRow title={say("按 F2 重新命名", "Press F2 to rename")} note={say("顶部一排用于调节亮度和音量时，需要同时按住 fn", "Hold fn as well while the top row changes brightness and volume")}><Toggle bare label={say("按 F2 重新命名", "Press F2 to rename")} value={finder().rename} onChange={(next) => void saveSetting("rename", next)} /></SettingRow>
      <Text style={{ paddingTop: 9, fontSize: 12, lineHeight: 18, color: page().sub }}>{say("仅当访达在最前面时有效，无需打开按键映射", "Works only while Finder is in front, without key remapping")}</Text>
    </View>
  );
}

function Swaps() {
  const [app, from, to] = [signal(""), signal(""), signal("")];
  const where = (id: string) => (id ? appName(id) : say("所有应用", "All apps"));
  const add = async () => {
    const [a, b] = [parseKeys(from()), parseKeys(to())];
    if (!a || !b) return toast(say("无法识别这个快捷键，请写成 ⌘⇧K 或 cmd+shift+k", "Couldn’t recognize that shortcut. Write it like ⌘⇧K or cmd+shift+k."), true);
    await swaps.set([...swaps().filter((s) => s.app !== app() || showKeys(s.from) !== showKeys(a)), { app: app(), from: a, to: b }]);
    from.set("");
    to.set("");
  };
  return (
    <View style={{ flex: 1 }}>
      <Head>{say("替换快捷键", "Replace shortcuts")}</Head>
      <Each of={swaps()} key={(s) => `${s.app} ${showKeys(s.from)}`}>
        {(swap) => (
          <View style={{ minHeight: 40, gap: 8, flexDirection: "row", alignItems: "center" }}>
            <Chip>{showKeys(swap().from)}</Chip>
            <Text style={{ fontSize: 13, color: page().sub }}>{say("当作", "acts as")}</Text>
            <Chip>{showKeys(swap().to)}</Chip>
            <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{where(swap().app)}</Text>
            <Act bare symbol="xmark" title={say(`移除 ${showKeys(swap().from)}，${where(swap().app)}`, `Remove ${showKeys(swap().from)}, ${where(swap().app)}`)} onPress={() => perform(() => swaps.set(swaps().filter((s) => s !== swap())))} />
          </View>
        )}
      </Each>
      <View style={{ paddingTop: 9, gap: 10 }}>
        <View style={{ gap: 10, flexDirection: "row", alignItems: "flex-end" }}>
          <View style={{ flex: 1 }}><TextField label={say("按", "Press")} placeholder={say("例如 ⌘⇧K", "For example ⌘⇧K")} value={from()} onChange={(v) => from.set(v)} /></View>
          <View style={{ flex: 1 }}><TextField label={say("当作", "Acts as")} placeholder={say("或 cmd+shift+k", "or cmd+shift+k")} value={to()} onChange={(v) => to.set(v)} /></View>
        </View>
        <View style={{ gap: 10, flexDirection: "row", alignItems: "center" }}>
          <View style={{ flex: 1 }}><Choices label={say("适用的应用", "App")} value={app()} options={[{ value: "", title: say("所有应用", "All apps") }, ...appList().map((a) => ({ value: a.id, title: a.name }))]} onChange={(v) => app.set(v)} /></View>
          <Act title={say("添加", "Add")} symbol="plus" onPress={() => perform(add)} />
        </View>
      </View>
    </View>
  );
}
