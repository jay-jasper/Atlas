// 光标旁的小窗，搜索面板里也是它：一个词先出释义，一句话直接出译文。
import { AiTrouble, colors, copyText, frame, look, openWindow, perform, say, searchText, setChrome, setSearchText, Symbol } from "atlas-sdk";
import { effect, type JSX, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { LANGUAGES } from "../shared/languages";
import { Device } from "../shared/Device";
import { meaning, Meaning, openInDictionary, speak, speaking } from "./dict";
import { type Engine, following, languageOf, type Made, nameOf, now, put } from "./engine";
import { gist, isWord } from "./entry";
import { keep } from "./history";

/** 一个小图标按钮。小窗里地方小，不写字。 */
function Tap(props: { title: string; symbol: string; run: () => unknown }) {
  return (
    <View role="button" accessibilityLabel={props.title} onPress={() => perform(props.run)} hoverStyle={{ backgroundColor: colors().selected }} style={{ width: 28, height: 28, borderRadius: 8, alignItems: "center", justifyContent: "center" }}>
      <Symbol name={props.symbol} size={14} color={colors().sub} />
    </View>
  );
}
const Speak = (props: { text: string; language: string }) => (
  <Tap title={speaking() === props.text ? say("别念了", "Stop reading") : say("念出来", "Read aloud")} symbol={speaking() === props.text ? "stop.fill" : "speaker.wave.2"} run={() => speak(props.text, props.language)} />
);
/** 小窗最上面那行归 Atlas 画，里面往下让开。 */
function Room(props: { children: JSX.Element | JSX.Element[] }) {
  return <View class={look().font} style={{ flex: 1, paddingTop: frame()?.top ?? 0 }}>{props.children}</View>;
}

export function Quick(props: { text?: string }) {
  const text = signal((props.text ?? "").trim());
  const to = signal("");
  const opened = signal<Engine[]>([]);
  const { made, best, again } = following(text, to);
  const word = () => (isWord(text()) ? text().trim() : "");
  const entry = meaning(word);
  const side = frame() ? 16 : 22;
  const first = () => now().engines[0];
  const good = (engine?: Engine): Made | undefined => {
    const one = engine && made()[engine];
    return one && "text" in one ? one : undefined;
  };
  const said = (engine: Engine) => {
    const one = made()[engine];
    return !one ? say("正在翻", "Translating") : "failed" in one ? one.failed : one.text;
  };
  const trouble = (engine?: Engine) => {
    const one = engine && made()[engine];
    return one && "failed" in one ? one.trouble : undefined;
  };
  effect(() => {
    const one = best();
    setChrome({
      search: false, title: one ? say(`翻成${languageOf(one.to)}`, `To ${languageOf(one.to)}`) : say("翻译", "Translate"),
      actions: [
        ...(one ? [{ title: say("复制译文", "Copy translation"), shortcut: "mod+enter", run: () => copyText(one.text) }, { title: say("替换选中的内容", "Replace the selection"), shortcut: "mod+shift+enter", run: () => put(one.text) }] : []),
        ...(entry() ? [{ title: say("在词典里打开", "Open in Dictionary"), run: () => openInDictionary(word()) }] : []),
        { title: say("翻译设置", "Translation settings"), run: () => openWindow("desk", { id: "settings" }) },
      ],
    });
  });
  return (
    <Room>
      <View style={{ paddingHorizontal: side, paddingTop: 4, paddingBottom: 8, gap: 6 }}>
        <Input
          testID="text" multiline autoFocus autoCorrect={false} autoCapitalize="none"
          accessibilityLabel={say("原文", "Original")} placeholder={say("写点什么，停下来就翻", "Write something. It translates when you pause")}
          value={text()} onChange={({ value }) => text.set(value)}
          style={{ minHeight: 24, maxHeight: frame() ? 92 : 132, fontSize: word() ? 20 : 14, fontWeight: word() ? 600 : 400, lineHeight: word() ? 27 : 21, color: colors().text, placeholderColor: colors().sub }}
        />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Device label={say("翻成", "Translate to")} value={to()} options={[{ value: "", title: best() && !to() ? say(`自动，${languageOf(best()!.to)}`, `Auto, ${languageOf(best()!.to)}`) : say("自动", "Automatic") }, ...LANGUAGES]} onChange={(v) => to.set(v)} />
          <View style={{ flex: 1 }} />
          <If when={text().trim()}><Speak text={text().trim()} language={best()?.from ?? ""} /></If>
        </View>
      </View>
      <View style={{ height: 1, marginHorizontal: side, backgroundColor: colors().selected }} />
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: side, paddingVertical: 12, gap: 14 }}>
          <If when={entry()}>{(found) => <Meaning entry={found()} color={colors().text} sub={colors().sub} />}</If>
          <If when={text().trim() && first()} else={<Text style={{ fontSize: 13, color: colors().sub }}>{first() ? "" : say("还没有打开哪个引擎，去翻译设置里打开一个", "No engine is on. Turn one on in translation settings")}</Text>}>
            <View style={{ gap: 4 }}>
              <If when={entry()}><Text style={{ fontSize: 12, color: colors().sub }}>{say("译文", "Translation")}</Text></If>
              <If when={trouble(first())} else={<Text testID="made" accessibilityLiveRegion="polite" style={{ userSelect: "text", fontSize: entry() ? 14 : 16, lineHeight: entry() ? 21 : 25, color: good(first()) ? colors().text : colors().sub }}>{said(first()!)}</Text>}>
                {(one) => <AiTrouble panel error={one()} again={(link) => again(first()!, link)} />}
              </If>
              <If when={good(first())}>
                {(one) => (
                  <View style={{ flexDirection: "row", marginLeft: -7 }}>
                    <Tap title={say("复制", "Copy")} symbol="doc.on.doc" run={() => copyText(one().text)} />
                    <Speak text={one().text} language={one().to} />
                    <Tap title={say("替换选中的内容", "Replace the selection")} symbol="arrow.left.arrow.right" run={() => put(one().text)} />
                  </View>
                )}
              </If>
            </View>
          </If>
          <If when={text().trim() && now().engines.length > 1}>
            <View style={{ gap: 2 }}>
              <Each of={now().engines.slice(1)} key={(one) => one}>
                {(engine) => {
                  const on = () => opened().includes(engine());
                  return (
                    <View style={{ marginHorizontal: -8, borderRadius: 10, backgroundColor: on() ? colors().land : "transparent" }}>
                      <View
                        role="button" accessibilityLabel={say(`${nameOf(engine())}翻的`, `From ${nameOf(engine())}`)} accessibilityState={{ expanded: on() }}
                        onPress={() => opened.update((all) => (on() ? all.filter((one) => one !== engine()) : [...all, engine()]))}
                        hoverStyle={{ backgroundColor: colors().selected }}
                        style={{ height: 32, paddingHorizontal: 8, gap: 8, borderRadius: 10, flexDirection: "row", alignItems: "center" }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: 600, numberOfLines: 1, color: colors().text }}>{nameOf(engine())}</Text>
                        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: colors().sub }}>{on() ? "" : said(engine()).replace(/\s+/g, " ")}</Text>
                        <Symbol name={on() ? "chevron.up" : "chevron.down"} size={10} color={colors().sub} />
                      </View>
                      <If when={on()}>
                        <View style={{ paddingHorizontal: 8, paddingBottom: 6, gap: 2 }}>
                          <If when={trouble(engine())} else={<Text style={{ userSelect: "text", fontSize: 14, lineHeight: 22, color: colors().text }}>{said(engine())}</Text>}>
                            {(one) => <AiTrouble panel error={one()} again={(link) => again(engine(), link)} />}
                          </If>
                          <If when={good(engine())}>{(one) => <View style={{ flexDirection: "row", marginLeft: -7 }}><Tap title={say("复制", "Copy")} symbol="doc.on.doc" run={() => copyText(one().text)} /><Tap title={say("替换选中的内容", "Replace the selection")} symbol="arrow.left.arrow.right" run={() => put(one().text)} /></View>}</If>
                        </View>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
        </View>
      </Scroll>
    </Room>
  );
}

/** 只查词典，字写在搜索框里。不碰翻译引擎，查什么都不联网。 */
export function Word(props: { text?: string }) {
  if (props.text) setSearchText(props.text.trim());
  const word = () => searchText().trim() || props.text?.trim() || "";
  const entry = meaning(word);
  const starred = signal("");
  // 收进翻译台的收藏，当生词本用
  const star = async () => {
    const found = entry();
    if (!found) return;
    await keep(word(), "system", { from: "", to: now().mine, text: gist(found) }, () => null, 1);
    starred.set(word());
  };
  effect(() => {
    const found = entry();
    setChrome({
      placeholder: say("打一个词", "Type a word"),
      actions: found ? [
        { title: say("复制释义", "Copy definition"), run: () => copyText(found.lines.join("\n")) },
        { title: say("念出来", "Read aloud"), shortcut: "mod+shift+s", run: () => speak(word(), /\p{Script=Han}/u.test(word()) ? "zh-Hans" : "en") },
        { title: say("收藏到翻译台", "Star in the translation desk"), shortcut: "mod+s", run: star },
        { title: say("在词典里打开", "Open in Dictionary"), shortcut: "mod+enter", run: () => openInDictionary(word()) },
      ] : [],
    });
  });
  const side = frame() ? 16 : 24;
  return (
    <Room>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: side, paddingVertical: 10, gap: 8 }}>
          <If when={entry()} else={<Text style={{ fontSize: 13, color: colors().sub }}>{entry() === null ? say("系统词典里没有这个词", "Not in the macOS dictionaries") : ""}</Text>}>
            {(found) => (
              <>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Text style={{ flex: 1, fontSize: 24, fontWeight: 600, color: colors().text }}>{found().word}</Text>
                  <Speak text={word()} language={/\p{Script=Han}/u.test(word()) ? "zh-Hans" : "en"} />
                  <Tap title={starred() === word() ? say("已收藏", "Starred") : say("收藏到翻译台", "Star in the translation desk")} symbol={starred() === word() ? "star.fill" : "star"} run={star} />
                </View>
                <Meaning entry={found()} color={colors().text} sub={colors().sub} />
              </>
            )}
          </If>
        </View>
      </Scroll>
    </Room>
  );
}
