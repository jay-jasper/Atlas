// 文字片段的设置：拿用户自己的一条片段演给他看，打的时候什么样、展开以后什么样。
import { accent, Act, AppsSetting, BAR, fade, page, say, saveSetting, setting, SettingGroup, SettingRow, Shortcuts, Symbol, Toggle, Tune } from "atlas-sdk";
import { type JSX, Scroll, Text, View } from "nsh";
import { TitleBar } from "nsh/base";
import { alive } from "./store";

type When = "now" | "keep" | "drop";
const WAYS: When[] = ["now", "keep", "drop"];
const NAMES: Record<When, () => string> = { now: () => say("输入后立即展开", "Right away"), keep: () => say("按空格后展开，保留空格", "After a space, which is kept"), drop: () => say("按空格后展开，移除空格", "After a space, which is removed") };

export function Habits(props: { load: () => unknown; save: () => unknown }) {
  /** 有缩写的第一条；一条都没有就举个例子。字母开头的总要等空格，演不出“马上”。 */
  const sample = () => {
    const own = alive().find((s) => s.keyword && !/^[\p{L}\p{N}]/u.test(s.keyword) && s.body.trim() && !s.body.includes("{"));
    const body = own?.body.split("\n")[0]!.trim() ?? say("上海市黄浦区中山东一路 12 号", "221B Baker Street, London");
    return { keyword: own?.keyword ?? ";dz", body: [...body].length > 14 ? `${[...body].slice(0, 13).join("")}…` : body };
  };
  const inside = () => setting("inside") === true;
  const undo = () => setting("undo") !== false;
  return (
    <>
      <TitleBar style={{ height: BAR, paddingLeft: 26, paddingRight: 14, alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{say("输入习惯", "Typing habits")}</Text>
        <Tune />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 26, paddingTop: 6, paddingBottom: 32, gap: 28 }}>
          <View style={{ gap: 10 }}>
            <Head>{say("缩写展开时机", "When keywords expand")}</Head>
            <View role="radiogroup" accessibilityLabel={say("缩写展开时机", "When keywords expand")} style={{ gap: 10 }}>
              <Each of={WAYS}>
                {(way) => {
                  const on = () => (setting("when") ?? "now") === way();
                  return (
                    <View role="radio" accessibilityLabel={NAMES[way()]()} accessibilityState={{ checked: on() }} onPress={() => void saveSetting("when", way())} hoverStyle={on() ? undefined : { backgroundColor: page().shore }} style={{ paddingVertical: 14, paddingLeft: 18, paddingRight: 20, gap: 18, borderRadius: 4, flexDirection: "row", alignItems: "center", backgroundColor: page().water, borderLeftWidth: 4, borderColor: on() ? accent() : fade(page().text, 0.14) }}>
                      <View style={{ width: 148 }}><Text style={{ fontSize: 13, lineHeight: 18, fontWeight: on() ? 700 : 400, color: page().text }}>{NAMES[way()]()}</Text></View>
                      <Typed>
                        <Ink>{sample().keyword}</Ink>
                        <If when={way() !== "now"}><Space /></If>
                      </Typed>
                      <Symbol name="arrow.right" size={12} color={page().sub} />
                      <Typed wide>
                        <Ink strong>{sample().body}</Ink>
                        <If when={way() === "keep"}><Space /></If>
                        <Caret />
                      </Typed>
                    </View>
                  );
                }}
              </Each>
            </View>
            <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("标点与空格作用相同。以字母开头的缩写，无论选择哪一项，都在输入空格或标点后展开", "Punctuation counts like a space. Keywords that start with a letter always wait for one")}</Text>
          </View>
          <View style={{ gap: 10 }}>
            <Head>{say("紧接在其他字符之后", "Right after other letters")}</Head>
            <View style={{ paddingVertical: 14, paddingHorizontal: 20, gap: 18, borderRadius: 4, flexDirection: "row", alignItems: "center", backgroundColor: page().water }}>
              <Typed><Ink pale>{say("寄到", "to")}</Ink><Ink>{sample().keyword}</Ink></Typed>
              <Symbol name="arrow.right" size={12} color={page().sub} />
              <Typed wide><Ink pale>{say("寄到", "to")}</Ink><Ink strong={inside()}>{inside() ? sample().body : sample().keyword}</Ink><Caret /></Typed>
              <Toggle bare label={say("在单词中间也展开", "Expand inside words")} value={inside()} onChange={(on) => void saveSetting("inside", on)} />
            </View>
          </View>
          <View style={{ gap: 10 }}>
            <Head>{say("在以下应用中不展开", "Don’t expand in")}</Head>
            <AppsSetting id="ignore" label={say("在以下应用中不展开", "Don’t expand in")} />
            <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("VS Code 和开启了“安全键盘输入”的终端不允许读取光标前的文字，因此本就无法展开，仍可以搜索后插入", "VS Code, and terminals with Secure Keyboard Entry on, hide the text before the cursor, so keywords don’t expand there anyway. You can still search and insert")}</Text>
          </View>
          <View style={{ gap: 10 }}>
            <Head>{say("误展开时", "When it expands by mistake")}</Head>
            <View style={{ paddingVertical: 14, paddingHorizontal: 20, gap: 18, borderRadius: 4, flexDirection: "row", alignItems: "center", backgroundColor: page().water }}>
              <Typed wide><Ink strong>{sample().body}</Ink><Caret /></Typed>
              <Text style={{ paddingVertical: 4, paddingHorizontal: 9, borderRadius: 6, overflow: "hidden", fontSize: 12, color: page().text, backgroundColor: page().selected, opacity: undo() ? 1 : 0.45 }}>{say("退格", "Delete")}</Text>
              <Typed><Ink>{undo() ? sample().keyword : `${[...sample().body].slice(0, -1).join("")}`}</Ink><Caret /></Typed>
              <Toggle bare label={say("展开后按退格恢复缩写", "Press Delete to undo an expansion")} value={undo()} onChange={(on) => void saveSetting("undo", on)} />
            </View>
            <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("展开后按一次退格，可恢复为输入的缩写。需在展开后 10 秒内且未按其他键时使用", "Press Delete right after it expands to get your keyword back. Works within 10 seconds, before you press any other key")}</Text>
          </View>
          <SettingGroup title={say("导入和导出", "Import and export")}>
            <SettingRow title={say("从其他软件导入", "Import from another app")} note={say("Raycast、TextExpander、Alfred、Espanso，和系统的“文本替换”", "Raycast, TextExpander, Alfred, Espanso, and the system’s Text Replacements")}><Act title={say("选择文件…", "Choose file…")} onPress={props.load} /></SettingRow>
            <SettingRow title={say("导出全部片段", "Export all snippets")} note={say("导出为一个文件，可以重新导入，也可供 Raycast 读取", "Exports one file you can import again. Raycast can read it too")}><Act title={say("导出", "Export")} disabled={!alive().length} onPress={props.save} /></SettingRow>
          </SettingGroup>
          <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
        </View>
      </Scroll>
    </>
  );
}

const Head = (props: { children: string }) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.children}</Text>;

/** 一行正在打的字，像纸上的一条线。 */
function Typed(props: { wide?: boolean; children?: JSX.Element }) {
  return <View style={{ flex: props.wide ? 1 : undefined, minWidth: 96, height: 32, gap: 3, flexDirection: "row", alignItems: "center", overflow: "hidden", borderBottomWidth: 1, borderColor: fade(page().text, 0.2) }}>{props.children}</View>;
}
const Ink = (props: { strong?: boolean; pale?: boolean; children: string }) => <Text style={{ fontSize: 14, numberOfLines: 1, fontWeight: props.strong ? 600 : 400, color: props.strong ? accent() : props.pale ? page().sub : page().text }}>{props.children}</Text>;
const Space = () => <View style={{ width: 18, height: 6, marginTop: 9, borderWidth: 1.5, borderTopWidth: 0, borderColor: accent() }} />;
const Caret = () => <View style={{ width: 2, height: 17, backgroundColor: page().text }} />;
