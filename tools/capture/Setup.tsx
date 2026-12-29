// 主窗口里的设置：一块缩小的屏幕，拖着小图放到哪个角；下面点小图上的按钮。旁边是文件、截的时候、认字和打码。窄了就上下排。
import { accent, Act, fade, files, inkOn, page, perform, program, say, saveSetting, Segments, setting, SettingGroup, SettingRow, Shortcuts, Symbol, Toggle } from "atlas-sdk";
import { PanResponder, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { open } from "../shared/hand";

const CORNERS = ["tl", "tr", "bl", "br"] as const;
export type Corner = (typeof CORNERS)[number];
const NAMES: Record<Corner, () => string> = { tl: () => say("左上", "Top left"), tr: () => say("右上", "Top right"), bl: () => say("左下", "Bottom left"), br: () => say("右下", "Bottom right") };
const BUTTONS: [key: string, symbol: string, name: () => string][] = [
  ["c", "doc.on.doc", () => say("复制", "Copy")], ["s", "square.and.arrow.down", () => say("保存", "Save")], ["a", "pencil.tip.crop.circle", () => say("标注", "Annotate")],
  ["p", "pin", () => say("贴住", "Pin")], ["u", "icloud.and.arrow.up", () => say("上传", "Upload")], ["d", "trash", () => say("删掉", "Delete")],
];
const ORDER = BUTTONS.map(([key]) => key).join("");
/** 点一下加上或去掉，顺序不变。 */
export const flip = (now: string, key: string) => [...ORDER].filter((one) => (one === key ? !now.includes(one) : now.includes(one))).join("");
/** 松手时小图的中心离哪个角近。 */
export const nearest = (x: number, y: number, width: number, height: number): Corner => `${y < height / 2 ? "t" : "b"}${x < width / 2 ? "l" : "r"}`;

/** 够不够左右各放一栏。 */
const WIDE = 860;
const text = (id: string, first: string) => setting<string | undefined>(id) || first;

export function Setup() {
  const width = signal(900);
  const wide = () => width() >= WIDE;
  return (
    <View style={{ flex: 1, borderTopWidth: 1, borderColor: page().shore }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
      <If when={wide()} else={<Scroll style={{ flex: 1 }}><View style={{ height: 300 }}><Stage /></View><CardButtons /><Options /></Scroll>}>
        <View style={{ flex: 1, flexDirection: "row" }}>
          <View style={{ flex: 1 }}><Stage /><CardButtons /></View>
          <View style={{ width: 400, borderLeftWidth: 1, borderColor: page().shore }}><Scroll style={{ flex: 1 }}><Options /></Scroll></View>
        </View>
      </If>
    </View>
  );
}
function Options() {
  return (
    <View style={{ paddingHorizontal: 20, paddingTop: 18, paddingBottom: 28, gap: 22 }}>
      <Saved />
      <SettingGroup title={say("截的时候", "While capturing")}>
        <SettingRow title={say("延时截图等多久", "Delay before a timed capture")}>
          <Segments label={say("延时截图等多久", "Delay before a timed capture")} value={text("delay", "3")} options={["3", "5", "10"].map((value) => ({ value, title: say(`${value} 秒`, `${value} s`) }))} onChange={(next) => void saveSetting("delay", next)} />
        </SettingRow>
        <SettingRow title={say("带上鼠标指针", "Include the pointer")} note={say("画面定住那一刻，指针在哪就画在哪", "Drawn where it was when the screen froze")}>
          <Toggle bare label={say("带上鼠标指针", "Include the pointer")} value={setting("pointer") === true} onChange={(on) => void saveSetting("pointer", on)} />
        </SettingRow>
        <SettingRow title={say("单独截窗口时，四角留透明", "Transparent corners on window captures")} note={say("关掉就垫白底。JPEG 没有透明，总是白底", "When off, corners are white. JPEG has no transparency, so it’s always white")}>
          <Toggle bare label={say("单独截窗口时，四角留透明", "Transparent corners on window captures")} value={setting("clear") !== false} onChange={(on) => void saveSetting("clear", on)} />
        </SettingRow>
      </SettingGroup>
      <SettingGroup title={say("认字和打码", "Text and redacting")}>
        <SettingRow title={say("认完字以后", "After reading text")}>
          <Segments label={say("认完字以后", "After reading text")} value={text("after", "copy")} options={[{ value: "copy", title: say("全部复制", "Copy it all") }, { value: "show", title: say("自己选", "Let me select") }]} onChange={(next) => void saveSetting("after", next)} />
        </SettingRow>
        <SettingRow title={say("打码时人脸也遮", "Cover faces when redacting")}>
          <Toggle bare label={say("打码时人脸也遮", "Cover faces when redacting")} value={setting("faces") !== false} onChange={(on) => void saveSetting("faces", on)} />
        </SettingRow>
      </SettingGroup>
      <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
    </View>
  );
}

/** 小屏幕：拖小图，松手落到最近的角；也能直接点一个角。 */
function Stage() {
  const room = signal({ width: 560, height: 360 });
  const by = signal<{ x: number; y: number } | null>(null);
  const wide = () => Math.max(200, Math.min(room().width - 72, (room().height - 60) * 1.6));
  const tall = () => wide() / 1.6;
  const card = () => ({ width: wide() * 0.22, height: wide() * 0.14 });
  const corner = () => text("corner", "br") as Corner;
  const spot = (at: Corner) => ({
    left: at.endsWith("l") ? 14 : wide() - 14 - card().width,
    top: at.startsWith("t") ? 14 + tall() * 0.05 : tall() - 14 - card().height,
  });
  const at = () => ({ left: spot(corner()).left + (by()?.x ?? 0), top: spot(corner()).top + (by()?.y ?? 0) });
  const over = () => nearest(at().left + card().width / 2, at().top + card().height / 2, wide(), tall());
  const drop = () => {
    const next = over();
    const moved = by();
    by.set(null);
    if (moved && next !== corner()) void saveSetting("corner", next);
  };
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_, { dx, dy }) => by.set({ x: dx, y: dy }),
    onPanResponderRelease: drop,
    onPanResponderTerminate: () => by.set(null),
  });
  return (
    <View style={{ flex: 1, minHeight: 220, alignItems: "center", justifyContent: "center", gap: 18 }} onLayout={({ bounds }) => room.set(bounds.size)}>
      <View testID="screen" role="radiogroup" accessibilityLabel={say("小图放在哪个角", "Corner for the card")} style={{ width: wide(), height: tall(), borderRadius: 12, overflow: "hidden", backgroundColor: fade(accent(), 0.16), boxShadow: `0 0 0 6px ${fade(page().text, 0.8)}, 0 18px 40px rgba(0, 0, 0, 0.2)` }}>
        <View style={{ position: "absolute", left: 0, right: 0, top: 0, height: tall() * 0.05, backgroundColor: fade(page().text, 0.12) }} />
        <View style={{ position: "absolute", left: wide() * 0.27, top: tall() * 0.2, width: wide() * 0.46, height: tall() * 0.5, padding: 14, gap: 9, borderRadius: 9, backgroundColor: page().water, boxShadow: "0 8px 22px rgba(0, 0, 0, 0.12)" }}>
          <Each of={["55%", "85%", "70%", "40%"] as const} key="index">{(width) => <View style={{ width: width(), height: 6, borderRadius: 3, backgroundColor: fade(page().text, 0.13) }} />}</Each>
        </View>
        <Each of={CORNERS}>
          {(one) => (
            <View
              role="radio"
              accessibilityLabel={NAMES[one()]()}
              accessibilityState={{ checked: corner() === one() }}
              onPress={() => void saveSetting("corner", one())}
              hoverStyle={{ backgroundColor: fade(page().text, 0.08) }}
              style={{ position: "absolute", ...spot(one()), ...card(), borderRadius: 8, borderWidth: 1.5, borderStyle: "dashed", borderColor: by() && over() === one() ? accent() : fade(page().text, 0.28) }}
            />
          )}
        </Each>
        <View testID="card" {...pan.panHandlers} style={{ position: "absolute", ...at(), ...card(), cursor: by() ? "grabbing" : "grab", borderRadius: 8, padding: 7, justifyContent: "flex-end", backgroundColor: accent(), boxShadow: `0 ${by() ? 12 : 4}px ${by() ? 24 : 12}px rgba(0, 0, 0, 0.3)` }}>
          <View style={{ flexDirection: "row", gap: 3, justifyContent: "center", pointerEvents: "none" }}>
            <Each of={[...text("buttons", ORDER)]}>{() => <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: fade(inkOn(accent()), 0.8) }} />}</Each>
          </View>
        </View>
      </View>
      <Text style={{ fontSize: 12, color: page().sub }}>{say("截完留一张小图。拖着它换个角", "A small card stays after each capture. Drag it to another corner")}</Text>
    </View>
  );
}

/** 小图上放哪些按钮，多久收起。 */
function CardButtons() {
  const upload = signal(true);
  open().then((found) => upload.set(found.includes("u")), (error: unknown) => console.warn(String(error)));
  const now = () => setting<string | undefined>("buttons") ?? ORDER;
  const missing = (key: string) => key === "u" && !upload();
  return (
    <View style={{ paddingHorizontal: 30, paddingBottom: 26, gap: 14 }}>
      <View style={{ gap: 4 }}>
        <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("小图上放什么", "What’s on the card")}</Text>
        <Text style={{ fontSize: 12, color: page().sub }}>{say("鼠标停上去才出现，这时按字母也行", "Shown when you hover. The letter keys work then too")}</Text>
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Each of={BUTTONS} key={([key]) => key}>
          {(one) => {
            const [key, symbol, name] = one();
            const on = () => now().includes(key);
            return (
              <View
                role="checkbox"
                accessibilityLabel={name() + (missing(key) ? say("，还没装", ", not installed") : "")}
                accessibilityState={{ checked: on() }}
                onPress={() => void saveSetting("buttons", flip(now(), key))}
                hoverStyle={{ opacity: 0.86 }}
                style={{ flex: 1, height: 74, gap: 5, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: on() ? fade(accent(), 0.16) : "transparent", boxShadow: on() ? "none" : `inset 0 0 0 1px ${fade(page().text, 0.14)}` }}
              >
                <Symbol name={symbol} size={17} color={on() ? accent() : page().sub} />
                <Text style={{ fontSize: 12, numberOfLines: 1, fontWeight: on() ? 600 : 400, color: on() ? page().text : page().sub }}>{name()}</Text>
                <Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{missing(key) ? say("还没装", "Not installed") : key === "d" ? "⌫" : key.toUpperCase()}</Text>
              </View>
            );
          }}
        </Each>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ fontSize: 13, color: page().text }}>{say("多久自己收起", "Hide by itself after")}</Text>
        <Segments label={say("多久自己收起", "Hide by itself after")} value={text("hold", "5")} options={["5", "10", "30"].map((value) => ({ value, title: say(`${value} 秒`, `${value} s`) }))} onChange={(next) => void saveSetting("hold", next)} />
      </View>
    </View>
  );
}

/** 存成什么：上面画着文件会叫什么、在哪。 */
function Saved() {
  const name = signal(setting<string | undefined>("name") ?? "");
  const folder = () => text("folder", "");
  const choose = () => perform(async () => {
    const [picked] = await files.pick({ folders: true, files: false });
    if (picked) await move(picked);
  });
  // 录屏也用这个文件夹，马上告诉它
  const move = async (to: string) => {
    await saveSetting("folder", to);
    await program.run("capture", ["folder", JSON.stringify({ folder: to })]);
  };
  return (
    <SettingGroup title={say("存成文件", "Saved files")}>
      <View style={{ paddingVertical: 14, gap: 12, flexDirection: "row", alignItems: "center" }}>
        <View style={{ width: 44, height: 44, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: fade(accent(), 0.14) }}><Symbol name="photo" size={20} color={accent()} /></View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{`${name().trim() || say("截图", "Screenshot")} 2026-12-29 15.04.05.${text("type", "png")}`}</Text>
          <Text style={{ fontSize: 12, numberOfLines: 2, color: page().sub }}>{folder() || say("图片/Atlas", "Pictures/Atlas")}</Text>
        </View>
      </View>
      <SettingRow title={say("名字开头", "Name starts with")}>
        <Input accessibilityLabel={say("名字开头", "Name starts with")} autoCorrect={false} placeholder={say("截图", "Screenshot")} value={name()} onChange={({ value }) => (name.set(value), void saveSetting("name", value))} style={{ width: 170, height: 28, paddingHorizontal: 10, borderRadius: 8, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }} />
      </SettingRow>
      <SettingRow title={say("格式", "Format")}>
        <Segments label={say("格式", "Format")} value={text("type", "png")} options={[["png", "PNG"], ["jpg", "JPEG"], ["heic", "HEIC"]].map(([value, title]) => ({ value: value!, title: title! }))} onChange={(next) => void saveSetting("type", next)} />
      </SettingRow>
      <SettingRow title={say("存在哪", "Save to")} note={folder() ? say("录屏也存在这里", "Recordings go here too") : undefined}>
        <If when={folder()}><Act title={say("用回默认", "Use default")} onPress={() => perform(() => move(""))} /></If>
        <Act title={say("换文件夹", "Choose")} onPress={choose} />
      </SettingRow>
      <SettingRow title={say("每张都留一份", "Keep a copy of every capture")} note={say("只复制的也留，标过的以后还能改。拿去打码的，原图不留", "Even ones you only copy, and marks stay editable. Originals you redact aren’t kept")}>
        <Toggle bare label={say("每张都留一份", "Keep a copy of every capture")} value={setting("keep") !== false} onChange={(on) => void saveSetting("keep", on)} />
      </SettingRow>
      <SettingRow title={say("留多久", "Keep them for")} note={say("过期的进废纸篓，收藏的一直留着", "Older ones go to the Trash. Starred ones stay")}>
        <Segments label={say("留多久", "Keep them for")} value={text("days", "30")} options={[["7", say("7 天", "7 d")], ["30", say("30 天", "30 d")], ["90", say("90 天", "90 d")], ["never", say("一直", "Always")]].map(([value, title]) => ({ value: value!, title: title! }))} onChange={(next) => void saveSetting("days", next)} />
      </SettingRow>
    </SettingGroup>
  );
}
