// 光标旁的小窗，搜索面板里也是它：一个词先出释义，一句话直接出译文。
import { accent, colors, copyText, fade, frame, handleBack, look, openWindow, perform, say, searchText, setChrome, setSearchText, Symbol } from "atlas-sdk";
import { cleanup, effect, type JSX, resource, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Check } from "./Check";
import { meaning, Meaning, openInDictionary, speak, speaking } from "./dict";
import { type Answer, type Engine, following, languageOf, nameOf, now, put } from "./engine";
import { gist, isWord } from "./entry";
import { type Entry, held, isStarred, keep, star, version } from "./history";
import { Languages, Margin, Pill, type Ways } from "./Paper";

/** 一个小图标按钮。小窗里地方小，只有容易认错的才写上字。 */
function Tap(props: { title: string; symbol: string; word?: string; on?: boolean; run: () => unknown }) {
  return (
    <View role="button" accessibilityLabel={props.title} onPress={() => perform(props.run)} hoverStyle={{ backgroundColor: colors().selected }} style={{ minWidth: 28, height: 28, paddingHorizontal: props.word ? 8 : 0, gap: 5, borderRadius: 8, flexDirection: "row", alignItems: "center", justifyContent: "center" }}>
      <Symbol name={props.symbol} size={14} color={props.on ? accent() : colors().sub} />
      <If when={props.word}>{(word) => <Text style={{ fontSize: 12, color: colors().sub }}>{word()}</Text>}</If>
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

/** 一家翻的：字、出错的话、能做的。`big` 是最上面那家。 */
function Said(props: { answer?: Answer; big: boolean; small: boolean; ways: Ways; stop: () => void; starred: boolean; star: () => unknown; /** 能翻回来核对时，原文和用的哪家。 */ check?: { source: string; engine: Engine } }) {
  const one = () => props.answer;
  const going = () => !one() || one()!.state === "going";
  const status = () => (one()?.waiting ? say("对方让等一等，马上自己再试", "Asked to wait. Retrying soon") : say("正在翻", "Translating"));
  const words = () => one()?.text || one()?.old || "";
  return (
    <View style={{ gap: 6 }}>
      <If when={words() || going()}>
        <Text testID={props.big ? "made" : undefined} style={{ userSelect: "text", fontSize: props.small ? 14 : 16, lineHeight: props.small ? 22 : 25, color: one()?.text ? colors().text : one()?.old ? fade(colors().text, 0.4) : colors().sub }}>
          {words() || status()}
          <If when={going() && one()?.text}><Text style={{ color: accent() }}>▍</Text></If>
        </Text>
      </If>
      <If when={one()?.state === "failed" || one()?.state === "stopped"}><Margin panel answer={one()!} ways={props.ways} /></If>
      <If when={going()} else={
        <If when={one()?.state === "done" ? one() : undefined}>
          {(done) => (
            <View style={{ flexDirection: "row", alignItems: "center", marginLeft: -7 }}>
              <Tap title={say("复制", "Copy")} symbol="doc.on.doc" run={() => copyText(done().text)} />
              <Speak text={done().text} language={done().to} />
              <Tap title={say("替换选中的内容", "Replace the selection")} symbol="text.insert" word={say("替换", "Replace")} run={() => put(done().text)} />
              <Tap title={props.starred ? say("取消收藏", "Unstar") : say("收藏", "Star")} symbol={props.starred ? "star.fill" : "star"} on={props.starred} run={props.star} />
            </View>
          )}
        </If>
      }>
        <If when={words()}><View style={{ flexDirection: "row", alignItems: "center", marginLeft: -7 }}><Tap title={say("停", "Stop")} symbol="stop.fill" run={props.stop} /><Text style={{ fontSize: 12, color: colors().sub }}>{status()}</Text></View></If>
      </If>
      <If when={one()?.state === "done" && one()!.from ? props.check : undefined}>{(check) => <Check panel source={check().source} engine={check().engine} answer={one()!} setup={props.ways.setup} />}</If>
    </View>
  );
}

export function Quick(props: { text?: string }) {
  const text = signal((props.text ?? "").trim());
  const from = signal("");
  const to = signal("");
  const opened = signal<Engine[]>([]);
  const picking = signal<"from" | "to" | null>(null);
  const first = () => now().engines[0];
  let last: Entry | null = null;
  const { made, best, again, stop } = following({
    text, from, to,
    want: () => now().engines.filter((engine, n) => n === 0 || now().all || opened().includes(engine)),
    done(typed, engine, result) {
      // 单词有词典，想留的自己收藏；这里只记句子
      if (now().history && now().popped && engine === first() && !isWord(typed)) void perform(async () => (last = await keep(typed, engine, result, () => last)));
    },
  });
  const word = () => (isWord(text()) ? text().trim() : "");
  const entry = meaning(word);
  const side = frame() ? 16 : 22;
  const setup = () => openWindow("prefs");
  const lead = () => (first() ? made()[first()!] : undefined);
  const source = () => from() || lead()?.from || best()?.from || "";
  const target = () => lead()?.to || best()?.to || "";
  // 收藏和翻译台是同一份，那边改了这里也跟着变
  const mine = resource(() => ({ typed: text().trim(), to: target(), version: version() }), (q) => (q.typed && q.to ? held(q.typed, q.to) : null));
  const starred = (engine?: Engine) => isStarred(mine(), engine && made()[engine]?.text);
  const mark = async (engine: Engine) => {
    const [had, one, typed] = [mine(), made()[engine], text().trim()];
    if (one?.state !== "done") return;
    if (had && starred(engine)) await star(had.id, false);
    else await keep(typed, engine, one, () => null, 1);
  };
  const check = (engine: Engine) => (entry() ? undefined : { source: text().trim(), engine });
  const pick = (which: "from" | "to") => picking.set(picking() === which ? null : which);
  // 开着语言表时，返回键先收起它
  effect(() => {
    const open = picking() !== null;
    handleBack(open ? () => { picking.set(null); return true; } : undefined);
  });
  cleanup(() => handleBack(undefined));
  effect(() => {
    const one = best();
    setChrome({
      search: false, title: one ? say(`翻成${languageOf(one.to)}`, `To ${languageOf(one.to)}`) : say("翻译", "Translate"),
      actions: [
        ...(one ? [{ title: say("复制译文", "Copy translation"), shortcut: "mod+enter", run: () => copyText(one.text) }, { title: say("替换选中的内容", "Replace the selection"), shortcut: "mod+shift+enter", run: () => put(one.text) }] : []),
        ...(lead()?.state === "done" ? [{ title: starred(first()) ? say("取消收藏", "Unstar") : say("收藏", "Star"), shortcut: "mod+s", run: () => mark(first()!) }] : []),
        ...(entry() ? [{ title: say("在词典里打开", "Open in Dictionary"), run: () => openInDictionary(word()) }] : []),
        ...(first() && made()[first()!]?.state === "going" ? [{ title: say("停下", "Stop"), shortcut: "mod+.", run: () => stop(first()!) }] : []),
        { title: say("翻译设置", "Translation settings"), run: setup },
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
          <Pill label={say("原文是", "Translate from")} title={from() ? languageOf(from()) : source() ? say(`认成${languageOf(source())}`, `Detected ${languageOf(source())}`) : say("自动认", "Detect")} open={picking() === "from"} press={() => pick("from")} />
          <Symbol name="arrow.right" size={10} color={colors().sub} />
          <Pill label={say("翻成", "Translate to")} title={to() ? languageOf(to()) : target() ? say(`自动，${languageOf(target())}`, `Auto, ${languageOf(target())}`) : say("自动", "Automatic")} open={picking() === "to"} press={() => pick("to")} />
          <View style={{ flex: 1 }} />
          <If when={text().trim()}><Speak text={text().trim()} language={source()} /></If>
        </View>
      </View>
      <View style={{ height: 1, marginHorizontal: side, backgroundColor: colors().selected }} />
      <If when={picking()}>
        {(which) => (
          <View style={{ flex: 1, paddingHorizontal: side - 18 }}>
            <Languages
              panel label={which() === "from" ? say("原文是", "Translate from") : say("翻成", "Translate to")} auto={which() === "from" ? say("自动认", "Detect") : say("自动", "Automatic")}
              value={which() === "from" ? from() : to()} choose={(language) => { (which() === "from" ? from : to).set(language); picking.set(null); }}
            />
          </View>
        )}
      </If>
      {/* 只藏不拆，正在翻回来的不会断 */}
      <View style={picking() ? { display: "none" } : { flex: 1 }}><Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: side, paddingVertical: 12, gap: 14 }}>
          <If when={entry()}>{(found) => <Meaning entry={found()} color={colors().text} sub={colors().sub} />}</If>
          <If when={text().trim() && first()} else={<Text style={{ fontSize: 13, color: colors().sub }}>{first() ? "" : say("还没有打开哪个引擎，去翻译设置里打开一个", "No engine is on. Turn one on in translation settings")}</Text>}>
            <View style={{ gap: 4 }}>
              <If when={entry()}><Text style={{ fontSize: 12, color: colors().sub }}>{say("译文", "Translation")}</Text></If>
              <Said big small={Boolean(entry())} answer={made()[first()!]} ways={{ again: (more) => again(first()!, more), setup }} stop={() => stop(first()!)} starred={starred(first())} star={() => mark(first()!)} check={check(first()!)} />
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
                        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: colors().sub }}>{on() ? "" : made()[engine()]?.text.slice(0, 200).replace(/\s+/g, " ") || made()[engine()]?.trouble?.message || (made()[engine()] ? say("正在翻", "Translating") : say("点开就翻", "Open to translate"))}</Text>
                        <Symbol name={on() ? "chevron.up" : "chevron.down"} size={10} color={colors().sub} />
                      </View>
                      <If when={on()}>
                        <View style={{ paddingHorizontal: 8, paddingBottom: 6 }}><Said big={false} small answer={made()[engine()]} ways={{ again: (more) => again(engine(), more), setup }} stop={() => stop(engine())} starred={starred(engine())} star={() => mark(engine())} check={check(engine())} /></View>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
        </View>
      </Scroll></View>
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
