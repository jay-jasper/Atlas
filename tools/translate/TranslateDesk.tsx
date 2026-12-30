// 翻译台：一张对开的稿纸，左页写原文，右页是译文。翻过的收在左边。
import { AiTrouble, accent, Act, BAR, copyText, fade, look, page, perform, say, SearchBox, Segments, Symbol, Tune } from "atlas-sdk";
import { type InputRef, type JSX, keymap, List, resource, Scroll, signal, Text, View } from "nsh";
import { Input, TitleBar } from "nsh/base";
import { LANGUAGES } from "../shared/languages";
import { type Answers, type Engine, following, languageOf, listed, type Made, nameOf, now } from "./engine";
import { meaning, Meaning, speak, speaking } from "./dict";
import { isWord } from "./entry";
import { Setup } from "./Setup";
import { clear, type Entry, find, forget, keep, star, version } from "./history";

/** 稿纸一行多高，字、横线都按它来。 */
const LINE = 32;
const EDGE = 30;

// 窗口关了再开，写到一半的还在
const text = signal("");
const to = signal("");
/** 现在这段已经有的译文，不用再翻。 */
let given: { typed: string; way: string; answers: Answers } | null = null;
/** 现在这段记在历史的哪一条。 */
const current = signal<Entry | null>(null);
/** 换了几段，用来认出晚到的是不是上一段的。 */
let turn = 0;
const about = (entry: Entry | null) => {
  turn++;
  current.set(entry);
};
const wayOf = (target: string) => target || `${now().mine} ${now().other}`;

/** 模型的名字可能很长。 */
const brief = (name: string) => (name.length > 14 ? `${name.slice(0, 13)}…` : name);

export function TranslateDesk(props: { settings?: boolean }) {
  const side = signal<"made" | "languages" | "settings">(props.settings ? "settings" : "made");
  const only = signal<Engine | null>(null);
  const query = signal("");
  const starred = signal(false);
  const opened = signal<string | null>(null);
  const clearing = signal(false);
  const paper = signal(400);
  const written = signal(0);
  const tall = signal(0);
  let left: InputRef | undefined;
  let box: InputRef | undefined;
  const { made, best, again } = following(text, to, {
    had: (typed, target) => (given?.typed === typed && given.way === wayOf(target) ? given.answers : undefined),
    done(typed, engine, result) {
      const way = wayOf(to());
      const same = given?.typed === typed && given.way === way;
      given = { typed, way, answers: { ...(same ? given!.answers : {}), [engine]: result } };
      // 几个引擎都翻时只记排在最前面的那份
      if (now().history && best() === result) void perform(async () => {
        const mine = turn;
        const entry = await keep(typed, engine, result, () => (mine === turn ? current() : null));
        if (mine === turn) current.set(entry); // 这会儿可能已经接着写了，还是同一条
      });
    },
  });
  const entries = resource(() => ({ text: query(), starred: starred(), version: version() }), (q) => find(q.text, q.starred));
  const engine = () => (only() && now().engines.includes(only()!) ? only()! : now().engines[0]);
  /** 开了几个引擎时，译文上面多一行挑着看，刚好占一行半，横线还和左页对齐。 */
  const many = () => now().engines.length > 1;
  /** 写的只是一个词，译文下面附上释义。 */
  const entry = meaning(() => (isWord(text()) ? text() : ""));
  const shown = () => (engine() ? made()[engine()!] : undefined);
  const ready = (): Made | undefined => {
    const one = shown();
    return one && "text" in one ? one : undefined;
  };
  const failed = () => {
    const one = shown();
    return one && "failed" in one ? one.failed : undefined;
  };
  const trouble = () => {
    const one = shown();
    return one && "failed" in one ? one.trouble : undefined;
  };
  /** 原文自己会滚，横线不跟着它走，写满一页就不画了。 */
  const ruled = () => written() <= paper() - LINE;

  const write = (value: string) => {
    text.set(value);
    opened.set(null);
    if (!value.trim()) about(null);
  };
  const fresh = () => {
    write("");
    side.set("made");
    left?.focus();
  };
  const aim = (language: string) => {
    to.set(language);
    side.set("made");
  };
  const swap = () => {
    const one = ready();
    if (!one) return;
    about(null);
    write(one.text);
    aim(listed(one.from));
  };
  const show = (entry: Entry) => {
    const target = listed(entry.target);
    const engines = now().engines;
    given = { typed: entry.text.trim(), way: wayOf(target), answers: { [engines.includes(entry.engine) ? entry.engine : (engines[0] ?? "system")]: { from: entry.source, to: entry.target, text: entry.made } } };
    text.set(entry.text);
    aim(target);
    about(entry);
    opened.set(entry.id);
  };
  const mark = async (entry: Entry, on: boolean) => {
    await star(entry.id, on);
    if (current()?.id === entry.id) current.set({ ...current()!, starred: Number(on) });
  };
  const save = async () => {
    const [entry, one, by] = [current(), ready(), engine()];
    if (entry) return mark(entry, !entry.starred);
    if (one && by) current.set(await keep(text().trim(), by, one, () => null, 1));
  };
  const drop = async (entry: Entry) => {
    opened.set(null);
    about(null);
    await forget(entry.id);
  };
  const copy = () => void perform(async () => {
    const one = ready();
    if (one) await copyText(one.text);
  });
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+n", fresh, here);
  keymap.bind("mod+f", () => box?.focus(), here);
  keymap.bind("mod+enter", copy, here);
  keymap.bind("mod+shift+s", swap, here);
  keymap.bind("escape", () => (side() !== "made" ? side.set("made") : clearing() ? clearing.set(false) : query.set("")), here);

  /** 中缝往里暗一点，像真的折过。 */
  const fold = (towards: string) => `linear-gradient(${towards}, rgba(0, 0, 0, ${look().dark ? 0.22 : 0.07}), rgba(0, 0, 0, 0))`;

  return (
    <View class={look().font} style={{ flex: 1, flexDirection: "row" }}>
      <View style={{ width: 236, backgroundColor: look().theme === "system" ? "transparent" : look().colors.fill }}>
        <TitleBar style={{ height: BAR }} />
        <View style={{ paddingHorizontal: 12, paddingBottom: 8, gap: 8 }}>
          <SearchBox handle={(node) => (box = node)} label={say("搜翻过的", "Search history")} value={query()} onChange={query.set} />
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Segments label={say("看哪些", "Show")} value={starred() ? "starred" : "all"} options={[{ value: "all", title: say("全部", "All") }, { value: "starred", title: say("收藏", "Starred") }]} onChange={(v) => starred.set(v === "starred")} />
            <View style={{ flex: 1 }} />
            <If when={!starred() && !query().trim() && entries()?.some((e) => !e.starred)}><Act bare symbol="trash" title={say("清空历史", "Clear history")} onPress={() => clearing.set(!clearing())} /></If>
          </View>
          <If when={clearing()}>
            <View style={{ padding: 12, gap: 10, borderRadius: 12, backgroundColor: page().water }}>
              <Text style={{ fontSize: 12, lineHeight: 18, color: page().text }}>{say("清空以后找不回来，收藏的会留下", "This can’t be undone. Starred ones stay")}</Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                <Act strong title={say("清空", "Clear")} onPress={() => perform(async () => {
                  clearing.set(false);
                  opened.set(null);
                  if (!current()?.starred) about(null);
                  await clear();
                })} />
                <Act title={say("算了", "Cancel")} onPress={() => clearing.set(false)} />
              </View>
            </View>
          </If>
          <If when={!now().history}><Text style={{ paddingHorizontal: 4, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("记录关着，新翻的不会留下", "History is off, so new translations aren’t kept")}</Text></If>
        </View>
        <If when={entries()?.length} else={
          <If when={entries() !== undefined && (now().history || query() || starred())}>
            <Text style={{ paddingTop: 28, paddingHorizontal: 20, fontSize: 12, lineHeight: 18, textAlign: "center", color: page().sub }}>
              {query().trim() ? say(`没有“${query().trim()}”`, `No results for “${query().trim()}”`) : starred() ? say("点星星收藏，清空时也会留下", "Star a translation to keep it when you clear the history") : say("翻过的会收在这里", "Your translations show up here")}
            </Text>
          </If>
        }>
          <List each={entries() ?? []} keyExtractor={(entry) => entry.id} estimatedItemSize={60} role="listbox" style={{ flex: 1 }}>
            {(entry) => <Past entry={entry()} on={opened() === entry().id} open={() => show(entry())} mark={() => perform(() => mark(entry(), !entry().starred))} drop={() => perform(() => drop(entry()))} />}
          </List>
        </If>
      </View>

      <View style={{ flex: 1, backgroundColor: page().panel }}>
        <TitleBar style={{ height: BAR, paddingHorizontal: 20, alignItems: "center" }}>
          <View style={{ flex: 1, paddingLeft: 10, flexDirection: "row", alignItems: "center" }}>
            <Text style={{ fontSize: 15, fontWeight: 600, numberOfLines: 1, color: page().text }}>{best()?.from ? languageOf(best()!.from) : say("原文", "Original")}</Text>
          </View>
          <Act bare symbol="arrow.left.arrow.right" title={say("换方向", "Swap languages")} disabled={!ready() || !ready()!.from} onPress={swap} />
          <View style={{ flex: 1, paddingLeft: 10, gap: 8, flexDirection: "row", alignItems: "center", justifyContent: "flex-end" }}>
            <View
              role="button"
              accessibilityLabel={say("翻成哪种语言", "Translate to")}
              accessibilityState={{ expanded: side() === "languages" }}
              onPress={() => side.set(side() === "languages" ? "made" : "languages")}
              hoverStyle={{ backgroundColor: page().selected }}
              style={{ flexShrink: 1, height: 28, paddingHorizontal: 10, gap: 6, borderRadius: 14, flexDirection: "row", alignItems: "center" }}
            >
              <Text style={{ flexShrink: 1, fontSize: 15, fontWeight: 600, numberOfLines: 1, color: page().text }}>{to() ? languageOf(to()) : best() ? languageOf(best()!.to) : say("自动", "Automatic")}</Text>
              <Symbol name={side() === "languages" ? "chevron.up" : "chevron.down"} size={10} />
            </View>
            <View style={{ flex: 1 }} />
            <Act bare symbol="slider.horizontal.3" title={say("翻译设置", "Translation settings")} on={side() === "settings"} onPress={() => side.set(side() === "settings" ? "made" : "settings")} />
            <Tune />
          </View>
        </TitleBar>

        <View style={{ flex: 1, marginHorizontal: 20, marginBottom: 20, flexDirection: "row", borderRadius: 12, boxShadow: `0 10px 30px rgba(0, 0, 0, ${look().dark ? 0.35 : 0.1})` }}>
          <View style={{ flex: 1, overflow: "hidden", borderTopLeftRadius: 12, borderBottomLeftRadius: 12, backgroundColor: page().water }}>
            <View style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: 26, backgroundImage: fold("270deg") }} />
            <View style={{ flex: 1 }} onLayout={({ bounds }) => paper.set(bounds.size.height)}>
              <Lines top={LINE / 2} height={ruled() ? paper() : 0} />
              <Input
                testID="text"
                ref={(node) => (left = node)}
                multiline
                autoFocus
                autoCorrect={false}
                autoCapitalize="none"
                accessibilityLabel={say("原文", "Original")}
                placeholder={say("写点什么，停下来就翻", "Write something. It translates when you pause")}
                value={text()}
                onChange={({ value }) => write(value)}
                onContentSizeChange={({ size }) => written.set(size.height)}
                style={{ flex: 1, paddingHorizontal: EDGE, paddingVertical: LINE / 2, fontSize: 17, lineHeight: LINE, color: page().text, placeholderColor: page().sub }}
              />
            </View>
            <Foot>
              <Act title={say("另起一页", "New page")} disabled={!text()} onPress={fresh} />
              <If when={text().trim()}><Act bare symbol={speaking() === text().trim() ? "stop.fill" : "speaker.wave.2"} title={speaking() === text().trim() ? say("别念了", "Stop reading") : say("念原文", "Read the original")} onPress={() => perform(() => speak(text().trim(), best()?.from ?? ""))} /></If>
              <View style={{ flex: 1 }} />
              <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{text() ? say(`${text().length} 个字`, `${text().length} characters`) : ""}</Text>
            </Foot>
          </View>
          <View style={{ width: 1, backgroundColor: page().shore }} />
          <View style={{ flex: 1, overflow: "hidden", borderTopRightRadius: 12, borderBottomRightRadius: 12, backgroundColor: page().water }}>
            <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 26, backgroundImage: fold("90deg") }} />
            <If when={side() === "made"} else={
              <Scroll style={{ flex: 1 }}>
                <View style={{ padding: 24 }}>
                  <If when={side() === "languages"} else={<Setup />}><Languages value={to()} choose={aim} /></If>
                </View>
              </Scroll>
            }>
              <View style={{ flex: 1 }}>
                <If when={many()}>
                  <View style={{ height: LINE * 1.5, paddingTop: 14, paddingHorizontal: EDGE - 8, flexDirection: "row" }}>
                    <Segments label={say("看谁翻的", "Translated by")} value={engine()!} options={now().engines.map((value) => ({ value, title: brief(nameOf(value)) }))} onChange={(v) => only.set(v)} />
                  </View>
                </If>
                <Scroll style={{ flex: 1 }}>
                  <View onLayout={({ bounds }) => tall.set(bounds.size.height)} style={{ minHeight: paper() - (many() ? LINE * 1.5 : 0), paddingHorizontal: EDGE, paddingTop: many() ? 0 : LINE / 2, paddingBottom: LINE / 2 }}>
                    <Lines top={many() ? 0 : LINE / 2} height={ruled() ? tall() : 0} />
                    <Text testID="made" accessibilityLiveRegion="polite" style={{ userSelect: "text", fontSize: 17, lineHeight: LINE, color: ready() || failed() ? page().text : page().sub }}>
                      {!engine() ? say("还没有打开哪个引擎，去翻译设置里打开一个", "No engine is on. Turn one on in translation settings")
                        : !text().trim() ? say("译文写在这一页", "The translation goes on this page")
                        : (ready()?.text ?? (trouble() ? "" : failed()) ?? say("正在翻", "Translating"))}
                    </Text>
                    <If when={entry()}>{(found) => <View style={{ marginTop: LINE }}><Meaning entry={found()} color={page().text} sub={page().sub} line={LINE} /></View>}</If>
                    <If when={trouble()}>{(one) => <View style={{ padding: 14, borderRadius: 14, backgroundColor: page().water }}><AiTrouble error={one()} again={(link) => again(engine()!, link)} /></View>}</If>
                    <If when={(failed() && !trouble()) || !engine()}><View style={{ marginTop: LINE / 2, alignSelf: "flex-start", borderRadius: 14, backgroundColor: page().water }}><Act title={say("翻译设置", "Translation settings")} onPress={() => side.set("settings")} /></View></If>
                  </View>
                </Scroll>
                <Foot>
                  <Act strong title={say("复制", "Copy")} symbol="doc.on.doc" disabled={!ready()} onPress={copy} />
                  <Act bare symbol={ready() && speaking() === ready()!.text ? "stop.fill" : "speaker.wave.2"} title={ready() && speaking() === ready()!.text ? say("别念了", "Stop reading") : say("念译文", "Read the translation")} disabled={!ready()} onPress={() => perform(() => speak(ready()!.text, ready()!.to))} />
                  <View style={{ flex: 1 }} />
                  <Act bare symbol={current()?.starred ? "star.fill" : "star"} title={current()?.starred ? say("取消收藏", "Unstar") : say("收藏", "Star")} on={current()?.starred === 1} disabled={!ready()} onPress={() => perform(save)} />
                </Foot>
              </View>
            </If>
          </View>
        </View>
      </View>
    </View>
  );
}

/** 稿纸的横线。用一条条细线，重复的渐变在有的行会画丢。 */
function Lines(props: { top: number; height: number }) {
  return (
    <View style={{ pointerEvents: "none", position: "absolute", left: EDGE, right: EDGE, top: props.top }}>
      <Each of={Array.from({ length: Math.max(0, Math.floor((props.height - props.top) / LINE)) }, (_, i) => i)} key={(i) => i}>
        {() => <View style={{ height: 1, marginTop: LINE - 1, backgroundColor: fade(accent(), 0.22) }} />}
      </Each>
    </View>
  );
}

function Foot(props: { children: JSX.Element | JSX.Element[] }) {
  return <View style={{ height: 52, paddingHorizontal: EDGE - 8, gap: 8, flexDirection: "row", alignItems: "center" }}>{props.children}</View>;
}

/** 二十种语言一眼看全，不用翻菜单。 */
function Languages(props: { value: string; choose: (language: string) => void }) {
  const auto = () => say(`自动，${languageOf(now().mine)}和${languageOf(now().other)}互译`, `Automatic, ${languageOf(now().mine)} ↔ ${languageOf(now().other)}`);
  return (
    <View role="radiogroup" accessibilityLabel={say("翻成哪种语言", "Translate to")} style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 4 }}>
      <Each of={[{ value: "", title: auto() }, ...LANGUAGES]} key={(l) => l.value}>
        {(language) => {
          const on = () => props.value === language().value;
          return (
            <View
              role="radio"
              accessibilityLabel={language().title}
              accessibilityState={{ checked: on() }}
              onPress={() => props.choose(language().value)}
              hoverStyle={{ backgroundColor: page().selected }}
              style={{ width: language().value ? "50%" : "100%", height: 36, paddingHorizontal: 12, borderRadius: 9, flexDirection: "row", alignItems: "center", backgroundColor: on() ? fade(accent(), 0.18) : "transparent" }}
            >
              <Text style={{ flex: 1, fontSize: 14, numberOfLines: 1, fontWeight: on() ? 600 : 400, color: page().text }}>{language().title}</Text>
              <If when={on()}><Symbol name="checkmark" size={11} color={page().text} /></If>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

function Past(props: { entry: Entry; on: boolean; open: () => void; mark: () => void; drop: () => void }) {
  const entry = () => props.entry;
  const line = (value: string) => value.slice(0, 200).replace(/\s+/g, " ");
  return (
    <View style={{ height: 60, paddingHorizontal: 8, paddingVertical: 2 }}>
      <View style={{ flex: 1, paddingRight: 4, borderRadius: 10, flexDirection: "row", alignItems: "center", backgroundColor: props.on ? fade(accent(), 0.18) : "transparent" }}>
        <View
          role="option"
          accessibilityLabel={line(entry().text)}
          accessibilityState={{ selected: props.on }}
          onPress={props.open}
          hoverStyle={props.on ? undefined : { backgroundColor: page().selected }}
          style={{ flex: 1, height: 56, paddingLeft: 10, paddingRight: 4, gap: 4, borderRadius: 10, justifyContent: "center" }}
        >
          <Text style={{ fontSize: 13, numberOfLines: 1, color: page().text }}>{line(entry().text)}</Text>
          <Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{line(entry().made)}</Text>
        </View>
        <If when={props.on}><Act bare symbol="trash" title={say("删掉这条", "Delete this one")} onPress={props.drop} /></If>
        <Act bare symbol={entry().starred ? "star.fill" : "star"} on={entry().starred === 1} title={entry().starred ? say("取消收藏", "Unstar") : say("收藏", "Star")} onPress={props.mark} />
      </View>
    </View>
  );
}
