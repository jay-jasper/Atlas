// 切换器自己的窗口：上面画着按住 ⌥ 出来的那一排，点旁边的键就照着动；下面画着程序坞和它的预览。
import { accent, Act, AppsSetting, Desk, DeskBar, fade, inkOn, page, perform, program, say, saveSetting, Segments, setting, Symbol, Toggle } from "atlas-sdk";
import { type JSX, resource, Scroll, signal, Text, View } from "nsh";
import { windowState } from "nsh/desktop";

interface Card {
  app: () => string;
  title: () => string;
  symbol: string;
  find: string;
}
/** 画里的窗口都是编的。 */
const NOTES: Card = { app: () => say("备忘录", "Notes"), title: () => say("第三章 初稿", "Chapter three"), symbol: "note.text", find: "beiwanglu bwl notes" };
const CARDS: Card[] = [
  { app: () => say("浏览器", "Browser"), title: () => say("城市漫步路线", "City walks"), symbol: "safari", find: "liulanqi" },
  NOTES,
  { ...NOTES, title: () => say("购物清单", "Shopping list") },
  { app: () => say("邮件", "Mail"), title: () => say("收件箱", "Inbox"), symbol: "envelope", find: "youjian" },
];
interface Scene {
  cards: Card[];
  chosen: number;
  note: string;
}
const hint = () => say("打字就能找　　W 关窗口　　M 最小化　　H 隐藏　　Q 退出", "Type to find    W close    M minimize    H hide    Q quit");

const on = () => setting("on") !== false;
const dock = () => setting("dock") === true;
const mod = () => (setting("key") === "cmd" ? "⌘" : "⌥");

export function Setup() {
  const first = (): Scene => ({ cards: CARDS, chosen: 1, note: "" });
  const scene = signal(first());
  // 去系统设置里打开以后回来，马上看得到
  const again = signal(0);
  const pictures = resource(() => `${windowState()?.focused} ${again()}`, () => program.json<boolean>("switcher", ["pictures"], { seconds: 10 }).catch(() => true));
  const askPictures = async () => {
    await program.json("switcher", ["pictures", "ask"], { seconds: 60 });
    again.set(again() + 1);
  };
  const without = (gone: (card: Card) => boolean, note: string): Scene => {
    const cards = scene().cards.filter((c) => !gone(c));
    return cards.length ? { cards, chosen: Math.min(scene().chosen, cards.length - 1), note } : first();
  };
  const now = () => scene().cards[scene().chosen]!;
  const step = (by: number) => scene.set({ ...scene(), note: "", chosen: (scene().chosen + by + scene().cards.length) % scene().cards.length });
  const KEYS: { keys: () => string; does: () => string; run: () => void }[] = [
    { keys: () => "Tab", does: () => say("下一个窗口，加 ⇧ 往前", "Next window, add ⇧ to go back"), run: () => step(1) },
    { keys: () => "`", does: () => say("只看这个应用的窗口", "Just this app’s windows"), run: () => scene.set({ cards: CARDS.filter((c) => c.symbol === NOTES.symbol), chosen: 1, note: "" }) },
    { keys: () => say("b w l", "n o t"), does: () => say("打字就找，中文名打拼音或首字母", "Type to find a window"), run: () => scene.set({ cards: CARDS.filter((c) => c.symbol === NOTES.symbol), chosen: 0, note: say("找：bwl", "Find: not") }) },
    { keys: () => "W", does: () => say("关掉这个窗口", "Close this window"), run: () => { const one = now(); scene.set(without((c) => c === one, "")); } },
    { keys: () => "M", does: () => say("最小化，排到最后", "Minimize, moves to the end"), run: () => { const one = now(); scene.set({ ...scene(), cards: [...scene().cards.filter((c) => c !== one), one], note: "" }); } },
    { keys: () => "H", does: () => say("隐藏这个应用，排到最后", "Hide the app, moves to the end"), run: () => { const { symbol } = now(); scene.set({ ...scene(), cards: [...scene().cards.filter((c) => c.symbol !== symbol), ...scene().cards.filter((c) => c.symbol === symbol)], note: "" }); } },
    { keys: () => "Q Q", does: () => say("按两下，退出这个应用", "Press twice to quit the app"), run: () => {
      const one = now();
      const question = say(`再按一次 Q，退出“${one.app()}”`, `Press Q again to quit ${one.app()}`);
      scene.set(scene().note === question ? without((c) => c.symbol === one.symbol, "") : { ...scene(), note: question });
    } },
    { keys: () => "/", does: () => say("要找 W、M、H、Q 开头的，先按它", "Press first to find names starting with W, M, H or Q"), run: () => scene.set({ ...scene(), note: say("找窗口：接着打字", "Find a window: keep typing") }) },
    { keys: () => "Esc", does: () => say("不换了", "Never mind"), run: () => scene.set(first()) },
  ];
  return (
    <Desk>
      <DeskBar clear title={say("窗口切换器", "Window switcher")} />
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingBottom: 28, gap: 26 }}>
          <Half
            title={say("按住键，换窗口", "Hold a key, switch windows")}
            note={say(`按住 ${mod()} 再按 Tab，松手就切过去。点下面的键，左边会照着动`, `Hold ${mod()}, press Tab, and let go to switch. Click a key below to see what it does`)}
            on={on()} label={say("按住键换窗口", "Switch windows with a key")} change={(next) => void saveSetting("on", next)}
            picture={<Overlay scene={scene()} pictures={pictures() !== false} pick={(chosen) => scene.set({ ...scene(), chosen, note: "" })} />}
          >
            <View style={{ alignItems: "flex-start" }}>
              <Segments label={say("用哪个键", "Shortcut")} value={String(setting("key") ?? "alt")} options={[{ value: "alt", title: "⌥ Tab" }, { value: "cmd", title: say("⌘ Tab，代替系统的", "⌘ Tab, instead of the system’s") }]} onChange={(next) => void saveSetting("key", next)} />
            </View>
            <View style={{ marginHorizontal: -8 }}>
              <Each of={KEYS} key="index">
                {(one) => (
                  <View role="button" accessibilityLabel={`${one().keys()} ${one().does()}`} onPress={() => one().run()} hoverStyle={{ backgroundColor: page().selected }} style={{ minHeight: 28, paddingHorizontal: 8, paddingVertical: 3, gap: 10, borderRadius: 8, flexDirection: "row", alignItems: "center" }}>
                    <View style={{ width: 52, height: 21, borderRadius: 5, alignItems: "center", justifyContent: "center", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.16)}, 0 1.5px 0 ${fade(page().text, 0.2)}` }}><Text style={{ fontSize: 11, fontWeight: 600, color: page().text }}>{one().keys()}</Text></View>
                    <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: page().text }}>{one().does()}</Text>
                  </View>
                )}
              </Each>
            </View>
          </Half>
          <Half
            title={say("程序坞预览", "Dock previews")}
            note={say("鼠标停在程序坞的图标上，列出它的窗口。点一个就切过去", "Rest the pointer on a Dock icon to see its windows. Click one to switch to it")}
            on={dock()} label={say("程序坞预览", "Dock previews")} change={(next) => void saveSetting("dock", next)}
            picture={<Peek pictures={pictures() !== false} />}
          >
            <Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{say("左上角的叉关掉那个窗口，用鼠标中键点也行。关着的时候什么都不运行", "The cross in the corner closes a window, and so does a middle click. Nothing runs while this is off")}</Text>
          </Half>
          <View style={{ gap: 18, flexDirection: "row", alignItems: "flex-start" }}>
            <View style={{ flex: 1, gap: 9 }}>
              <Text role="header" style={{ fontSize: 15, fontWeight: 600, color: page().text }}>{say("不出现的应用", "Apps to leave out")}</Text>
              <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("它们的窗口不列出来，程序坞上也不预览", "Their windows are never listed or previewed")}</Text>
              <AppsSetting id="ignore" label={say("不出现的应用", "Apps to leave out")} />
            </View>
            <View style={{ flex: 1, gap: 9, alignItems: "flex-start" }}>
              <Text role="header" style={{ fontSize: 15, fontWeight: 600, color: page().text }}>{say("窗口的小图", "Window pictures")}</Text>
              <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{pictures() === false ? say("现在只显示图标和标题。要看到窗口里的样子，得让 Atlas 录屏；图只在切换时用，不存下来", "You see icons and titles for now. To show what’s inside each window, Atlas needs screen recording. Pictures are used only while switching and never saved") : say("已经能看到窗口里的样子。图只在切换时用，不存下来", "You can see what’s inside each window. Pictures are used only while switching and never saved")}</Text>
              <If when={pictures() === false}><Act title={say("让 Atlas 录屏", "Allow screen recording")} onPress={() => perform(askPictures)} /></If>
            </View>
          </View>
        </View>
      </Scroll>
    </Desk>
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
    <View role={props.pick ? "button" : undefined} accessibilityLabel={props.pick ? `${props.card.app()} ${props.card.title()}` : undefined} onPress={props.pick} style={{ flex: 1, maxWidth: 128, padding: 7, gap: 7, borderRadius: 9, backgroundColor: props.chosen ? fade(page().text, 0.14) : "transparent" }}>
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
        <Icon symbol={props.card.symbol} size={14} />
        <Text style={{ flex: 1, fontSize: 11, numberOfLines: 1, color: page().text }}>{props.card.title()}</Text>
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
