// 剪贴板自己的设置页：打开成什么样、留多久、留多少、哪些不记。能画出来的都画出来。
import { accent, Act, AppsSetting, DeskBar, fade, page, say, saveSetting, Segments, setting, SettingGroup, SettingRow, Sheet, Shortcuts, Symbol, Toggle } from "atlas-sdk";
import { Scroll, signal, Text, View } from "nsh";
import { bytes, extra, type Kind, KINDS, limits, type Totals } from "./history";
import { KIND_NAMES } from "./look";
import { mask } from "./secret";

const SHAPES = ["caret", "bottom", "side", "panel"] as const;
type Shape = (typeof SHAPES)[number];
const SHAPE_NAMES: Record<Shape, () => string> = {
  caret: () => say("光标旁小窗", "By the cursor"), bottom: () => say("底边横条", "Bottom shelf"), side: () => say("侧边竖条", "Side strip"), panel: () => say("搜索面板", "Atlas panel"),
};
/** 天数，`0` 是不限；柱子多高。 */
const KEEPS: [days: string, zh: string, en: string, height: number][] = [["1", "1 天", "1 day", 14], ["7", "1 周", "1 week", 24], ["30", "1 个月", "1 mo", 36], ["90", "3 个月", "3 mo", 50], ["365", "1 年", "1 year", 66], ["0", "不限", "Forever", 84]];
const LIMITS = [256, 512, 1024, 2048, 5120];
const mega = (n: number) => (n >= 1024 ? `${Math.round((n / 1024) * 10) / 10} GB` : `${n} MB`);
const SHADES: Record<Kind, number> = { image: 1, file: 0.76, text: 0.55, link: 0.38, color: 0.24 };

export function Rules(props: { sums?: Totals }) {
  /** 改短、改小会删东西，先说会删几条。 */
  const asking = signal<{ id: string; value: string | number; count: number } | null>(null);
  const less = async (id: string, value: string | number, days: number, mega: number) => {
    asking.set(null);
    const count = (await extra(days, mega)).length;
    if (count) asking.set({ id, value, count });
    else await saveSetting(id, value);
  };
  return (
    <>
      <DeskBar title={say("设置", "Settings")} note={props.sums ? say(`现在存着 ${props.sums.kinds.all ?? 0} 条`, `${props.sums.kinds.all ?? 0} items kept now`) : ""} />
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 22, paddingTop: 6, paddingBottom: 30, gap: 26 }}>
          <Shapes />
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: "row", gap: 16 }}>
              <Keep choose={(days) => less("keep", days, Number(days), limits().mega)} />
              <Room sums={props.sums} choose={(mega) => less("limit", mega, limits().days, mega)} />
            </View>
            <If when={asking()}>
              {(ask) => (
                <Sheet style={{ paddingVertical: 12, paddingHorizontal: 18, gap: 8, flexDirection: "row", alignItems: "center" }}>
                  <Text role="alert" style={{ flex: 1, fontSize: 13, lineHeight: 18, color: page().text }}>{say(`这样改会马上删掉 ${ask().count} 条，找不回来`, `This deletes ${ask().count} ${ask().count === 1 ? "item" : "items"} right away, for good`)}</Text>
                  <Act title={say("不改了", "Cancel")} onPress={() => asking.set(null)} />
                  <Act strong title={say("改，并删掉", "Change and delete")} onPress={() => { asking.set(null); return saveSetting(ask().id, ask().value); }} />
                </Sheet>
              )}
            </If>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Symbol name="lock" size={12} color={accent()} />
              <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("置顶的、分组里的、起了名字的，到期或放满了都不会自动删", "Pinned, grouped and named items are never removed automatically, even when old or out of room")}</Text>
            </View>
          </View>
          <View style={{ gap: 8 }}>
            <Head>{say("哪些不记", "What not to record")}</Head>
            <Sheet style={{ padding: 16, gap: 12 }}>
              <Text style={{ fontSize: 13, color: page().text }}>{say("在这些应用里复制的，一律不记。密码类应用默认就在里面", "Nothing copied in these apps is recorded. Password managers are here by default")}</Text>
              <AppsSetting id="ignore" label={say("不记这些应用里复制的", "Don’t record copies from")} />
              <Secrets />
            </Sheet>
          </View>
          <Plain />
          <SettingGroup title={say("还记什么", "Also")}>
            <SettingRow title={say("从 iPhone 和其他 Mac 传来的也记", "Also record what comes from your iPhone or other Macs")} note={say("会马上下载，大图可能要等", "It downloads right away, so large images may take a while")}>
              <Toggle bare label={say("从 iPhone 和其他 Mac 传来的也记", "Also record what comes from your iPhone or other Macs")} value={setting("remote") === true} onChange={(on) => void saveSetting("remote", on)} />
            </SettingRow>
            <SettingRow title={say("认出图片里的文字和二维码", "Read text and QR codes in images")} note={say("在本机做，没人用电脑时才做，之后能用文字搜到图片", "Done on this computer while it’s idle, so you can find images by their text")}>
              <Toggle bare label={say("认出图片里的文字和二维码", "Read text and QR codes in images")} value={setting("ocr") === true} onChange={(on) => void saveSetting("ocr", on)} />
            </SettingRow>
          </SettingGroup>
          <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
        </View>
      </Scroll>
    </>
  );
}

const Head = (props: { children: string }) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.children}</Text>;

/** 像密钥的：拿一条编的演给用户看。 */
function Secrets() {
  const skip = () => setting("secrets") === "skip";
  const label = () => say("像密钥的内容", "Things that look like secrets");
  return (
    <View style={{ paddingTop: 14, gap: 12, borderTopWidth: 1, borderColor: page().shore, flexDirection: "row", alignItems: "center" }}>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ fontSize: 13, color: page().text }}>{label()}</Text>
        <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{skip() ? say("私钥、访问令牌这类，复制了也不记", "Private keys, access tokens and the like aren’t recorded") : say("私钥、访问令牌这类，盖住后面的字，照样能粘贴", "Private keys, access tokens and the like are covered on screen. You can still paste them")}</Text>
      </View>
      <View style={{ height: 28, paddingHorizontal: 10, borderRadius: 8, justifyContent: "center", backgroundColor: page().selected, opacity: skip() ? 0.45 : 1 }}>
        <Text style={{ fontSize: 12, fontFamily: "ui-monospace", textDecorationLine: skip() ? "line-through" : "none", color: page().text }}>{mask("AKIAIOSFODNN7EXAMPLE")}</Text>
      </View>
      <Segments label={label()} value={skip() ? "skip" : "mask"} options={[{ value: "mask", title: say("打码显示", "Hide on screen") }, { value: "skip", title: say("不记", "Don’t record") }]} onChange={(next) => void saveSetting("secrets", next)} />
    </View>
  );
}

/** 按快捷键打开成什么样，每种画个大概。 */
export function Shapes() {
  const label = () => say("按快捷键打开成什么样", "How the shortcut opens it");
  return (
    <View style={{ gap: 10 }}>
      <Head>{label()}</Head>
      <View role="radiogroup" accessibilityLabel={label()} style={{ flexDirection: "row", gap: 14 }}>
        <Each of={SHAPES}>
          {(shape) => {
            const on = () => (setting("look") ?? "caret") === shape();
            return (
              <View role="radio" accessibilityLabel={SHAPE_NAMES[shape()]()} accessibilityState={{ checked: on() }} onPress={() => void saveSetting("look", shape())} style={{ flex: 1, gap: 8 }}>
                <View style={{ height: 112, borderRadius: 14, overflow: "hidden", backgroundColor: page().water, boxShadow: on() ? `0 0 0 3px ${accent()}` : `0 0 0 1px ${fade(page().text, 0.1)}` }}><Sketch shape={shape()} on={on()} /></View>
                <Text style={{ fontSize: 13, textAlign: "center", fontWeight: on() ? 600 : 400, color: page().text }}>{SHAPE_NAMES[shape()]()}</Text>
              </View>
            );
          }}
        </Each>
      </View>
      <Text style={{ fontSize: 12, color: page().sub }}>{say("从 Atlas 搜索面板里打开时，总是在面板里看", "Opened from the Atlas panel, it always shows there")}</Text>
    </View>
  );
}

/** 一块小屏幕：淡的几行是用户的文章，有颜色的是剪贴板的窗口。 */
function Sketch(props: { shape: Shape; on: boolean }) {
  const ink = (strength: number) => fade(page().text, strength);
  const fill = () => (props.on ? accent() : ink(0.42));
  const at = { caret: { left: 48, top: 44, width: 58, height: 54 }, bottom: { left: 8, right: 8, bottom: 8, height: 34 }, side: { right: 8, top: 8, bottom: 8, width: 38 }, panel: { left: "24%", right: "24%", top: 22, height: 58 } } as const;
  return (
    <>
      <Each of={[18, 30]} key="index">{(top, i) => <View style={{ position: "absolute", left: 16, top: top(), width: i() ? 30 : 84, height: 5, borderRadius: 3, backgroundColor: ink(0.16) }} />}</Each>
      <If when={props.shape === "caret"}><View style={{ position: "absolute", left: 49, top: 27, width: 2, height: 12, backgroundColor: accent() }} /></If>
      <View style={{ position: "absolute", borderRadius: 7, padding: 7, gap: 6, flexDirection: props.shape === "bottom" ? "row" : "column", backgroundColor: fill(), ...at[props.shape] }}>
        <If when={props.shape === "bottom"} else={<Each of={["80%", "55%", "70%", "40%"] as const}>{(width) => <View style={{ width: width(), height: 4, borderRadius: 2, backgroundColor: fade("#FFFFFF", 0.75) }} />}</Each>}>
          <Each of={[1, 2, 3, 4]}>{() => <View style={{ flex: 1, borderRadius: 4, backgroundColor: fade("#FFFFFF", 0.55) }} />}</Each>
        </If>
      </View>
    </>
  );
}

/** 留多久：柱子越高留得越久，点哪根就到哪根。 */
function Keep(props: { choose: (days: string) => unknown }) {
  const now = () => String(setting("keep") ?? "90");
  const at = () => KEEPS.findIndex(([days]) => days === now());
  return (
    <Sheet style={{ flex: 1, padding: 18, gap: 14 }}>
      <Head>{say("留多久", "Keep for")}</Head>
      <View role="radiogroup" accessibilityLabel={say("留多久", "Keep for")} style={{ height: 112, flexDirection: "row", alignItems: "flex-end", gap: 6 }}>
        <Each of={KEEPS} key={([days]) => days}>
          {(one, i) => (
            <View role="radio" accessibilityLabel={say(one()[1], one()[2])} accessibilityState={{ checked: i() === at() }} onPress={() => void props.choose(one()[0])} hoverStyle={{ opacity: 0.8 }} style={{ flex: 1, height: 112, gap: 7, justifyContent: "flex-end", alignItems: "center" }}>
              <View style={{ width: "100%", height: one()[3], borderRadius: 7, backgroundColor: i() <= at() ? fade(accent(), 0.35 + (0.65 * (i() + 1)) / (at() + 1)) : page().selected }} />
              <Text style={{ fontSize: 11, numberOfLines: 1, fontWeight: i() === at() ? 700 : 400, color: i() === at() ? page().text : page().sub }}>{say(one()[1], one()[2])}</Text>
            </View>
          )}
        </Each>
      </View>
      <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{now() === "0" ? say("不会因为旧就删掉", "Nothing is removed for being old") : say(`比 ${KEEPS[at()]?.[1] ?? ""}更早的自动删掉`, `Older items are removed`)}</Text>
    </Sheet>
  );
}

/** 占多少：一条长条是上限，里面按类型分段。 */
function Room(props: { sums?: Totals; choose: (mega: number) => unknown }) {
  const limit = () => Math.max(1, Number(setting("limit")) || 1024);
  const used = () => props.sums?.size ?? 0;
  const kinds = () => KINDS.filter((kind) => props.sums?.sizes[kind]).sort((a, b) => SHADES[b] - SHADES[a]);
  const part = (size: number) => Math.min(1, size / (limit() * 1_048_576));
  const options = () => [...new Set([...LIMITS, limit()])].sort((a, b) => a - b).map((n) => ({ value: String(n), title: mega(n) }));
  return (
    <Sheet style={{ flex: 1, padding: 18, gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "baseline" }}>
        <View style={{ flex: 1 }}><Head>{say("最多占多少", "Use at most")}</Head></View>
        <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{say(`用了 ${bytes(used())}，上限 ${mega(limit())}`, `${bytes(used())} of ${mega(limit())}`)}</Text>
      </View>
      <View style={{ height: 26, borderRadius: 8, overflow: "hidden", flexDirection: "row", backgroundColor: page().selected }}>
        <Each of={kinds()}>{(kind) => <View style={{ width: `${part(props.sums?.sizes[kind()] ?? 0) * 100}%`, minWidth: 3, backgroundColor: fade(accent(), SHADES[kind()]) }} />}</Each>
      </View>
      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignContent: "flex-start", columnGap: 14, rowGap: 6 }}>
        <Each of={kinds()}>
          {(kind) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: fade(accent(), SHADES[kind()]) }} />
              <Text style={{ fontSize: 12, color: page().sub }}>{`${KIND_NAMES[kind()]()} ${bytes(props.sums?.sizes[kind()] ?? 0)}`}</Text>
            </View>
          )}
        </Each>
      </View>
      <View style={{ flexDirection: "row" }}><Segments label={say("最多占多少", "Use at most")} value={String(limit())} options={options()} onChange={(next) => void props.choose(Number(next))} /></View>
      <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("满了先删最旧的", "When it’s full, the oldest go first")}</Text>
    </Sheet>
  );
}

/** 从哪复制、贴到哪，中间变成纯文本。 */
function Plain() {
  const every = () => say("不管哪个应用，从历史里粘贴都去掉格式", "Whatever the app, paste from the history without formatting");
  const side = (id: string, title: string) => (
    <View style={{ flex: 1, gap: 10 }}>
      <Text style={{ fontSize: 13, color: page().text }}>{title}</Text>
      <AppsSetting id={id} label={title} />
    </View>
  );
  return (
    <View style={{ gap: 8 }}>
      <Head>{say("总是用纯文本", "Always plain text")}</Head>
      <Sheet style={{ padding: 16, gap: 14 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Text style={{ flex: 1, fontSize: 13, color: page().text }}>{every()}</Text>
          <Toggle bare label={every()} value={setting("plainAll") === true} onChange={(on) => void saveSetting("plainAll", on)} />
        </View>
        <If when={setting("plainAll") !== true}>
        <View style={{ paddingTop: 14, gap: 18, borderTopWidth: 1, borderColor: page().shore, flexDirection: "row", alignItems: "center" }}>
        {side("plainFrom", say("从这些应用复制的", "Copied from these apps"))}
        <View style={{ alignItems: "center", gap: 5 }}>
          <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: fade(accent(), 0.14) }}><Symbol name="textformat" size={15} color={accent()} /></View>
          <Text style={{ fontSize: 11, color: page().sub }}>{say("去掉格式", "No formatting")}</Text>
        </View>
        {side("plainTo", say("粘贴到这些应用的", "Pasted into these apps"))}
        </View>
        </If>
      </Sheet>
    </View>
  );
}
