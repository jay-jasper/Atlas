// 翻译台：一张对开的稿纸，左页写原文，右页是译文，一段对一段。翻过的收在左边。
import { accent, Act, type AtlasError, BAR, copyText, fade, files, look, openWindow, page, perform, say, SearchBox, Segments, Symbol, toast, Tune } from "atlas-sdk";
import { announce, effect, type InputRef, type JSX, keymap, List, resource, Scroll, type ScrollRef, signal, Text, untracked, View } from "nsh";
import { Input, TitleBar } from "nsh/base";
import { WINDOWS } from "../shared/models";
import { here } from "../shared/paths";
import { Check } from "./Check";
import { type Answers, change, doing, type Engine, finished, following, languageOf, listed, nameOf, now, reach } from "./engine";
import { meaning, Meaning, speak, speaking } from "./dict";
import { isWord } from "./entry";
import { clear, type Entry, find, forget, gone, isStarred, keep, read, restore, star, stars, version } from "./history";
import { ankiOf, csvOf } from "./keepsake";
import { across, blocksOf, joins } from "./pages";
import { EDGE, ink, LINE, Lines, Margin, Marks, Tongue } from "./Paper";

const PICTURES = /\.(?:png|jpe?g|heic|webp|tiff?|gif|bmp)$/i;

// 窗口关了再开，写到一半的还在
const text = signal("");
const from = signal("");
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
const wayOf = () => `${from()} ${to() || `${now().mine} ${now().other}`} ${now().join}`;

/** 模型的名字可能很长。 */
const brief = (name: string) => (name.length > 14 ? `${name.slice(0, 13)}…` : name);

export function TranslateDesk(props: { picture: (file: string) => unknown }) {
  const picking = signal<"from" | "to" | null>(null);
  const only = signal<Engine | null>(null);
  const query = signal("");
  const starred = signal(false);
  const opened = signal<string | null>(null);
  const clearing = signal(false);
  const saving = signal(false);
  const paper = signal(400);
  const written = signal(0);
  const tall = signal(0);
  const over = signal(false);
  let left: InputRef | undefined;
  let box: InputRef | undefined;
  const engine = () => (only() && now().engines.includes(only()!) ? only()! : now().engines[0]);
  const { made, best, again, stop } = following({
    text, from, to,
    // 只翻正在看的那家，别的点了再翻，省额度
    want: () => (now().all ? now().engines : engine() ? [engine()!] : []),
    had: (typed) => (given?.typed === typed && given.way === wayOf() ? given.answers : undefined),
    done(typed, by, result) {
      const way = wayOf();
      const same = given?.typed === typed && given.way === way;
      const answer = made()[by]!;
      given = { typed, way, answers: { ...(same ? given!.answers : {}), [by]: answer } };
      if (by === engine()) announce(result.text);
      // 几个引擎都翻时只记正在看的那份
      if (now().history && by === engine()) void perform(async () => {
        const mine = turn;
        const entry = await keep(typed, by, result, () => (mine === turn ? current() : null));
        if (mine === turn) current.set(entry); // 这会儿可能已经接着写了，还是同一条
      });
    },
  });
  const entries = resource(() => ({ text: query(), starred: starred(), version: version() }), (q) => find(q.text, q.starred));
  /** 开了几个引擎时，译文上面多一行挑着看，刚好占一行半，横线还和左页对齐。 */
  const many = () => now().engines.length > 1;
  /** 写的只是一个词，译文下面附上释义。 */
  const entry = meaning(() => (isWord(text()) ? text() : ""));
  const shown = () => (engine() ? made()[engine()!] : undefined);
  const ready = () => (shown()?.state === "done" ? shown() : undefined);
  const going = () => shown()?.state === "going";
  const marked = () => isStarred(current(), ready()?.text);
  /** 原文是什么语言：用户定的，或者翻的时候认出来的。 */
  const source = () => from() || shown()?.from || best()?.from || "";
  const target = () => to() || shown()?.to || best()?.to || "";

  // 左右对照
  const blocks = () => blocksOf(text(), now().join);
  /** 不接的话有几处断行。 */
  const breaks = () => joins(blocksOf(text(), true));
  const rows = () => shown()?.rows ?? [];
  const top = LINE / 2;
  const madeTop = () => (many() ? 0 : top);
  const tops = { left: signal<number[]>([]), right: signal<number[]>([]) };
  /** 每段译文在左页、右页的顶。 */
  const pairs = (): [number[], number[]] => [rows().map((row) => tops.left()[row.first] ?? 0), tops.right().slice(0, rows().length)];
  const paired = () => rows().length > 1;
  const hot = signal<number | null>(null);
  const point = (side: 0 | 1, y: number) => {
    const at = pairs()[side].findLastIndex((one) => one <= y);
    hot.set(at < 0 ? null : at);
  };
  const lit = (n: number) => paired() && hot() === n;
  const litLeft = (n: number) => {
    const row = hot() === null || !paired() ? undefined : rows()[hot()!];
    return Boolean(row && n >= row.first && n <= row.last);
  };

  // 一起滚：鼠标在哪页，哪页带着另一页走
  const pages: { left?: ScrollRef; right?: ScrollRef } = {};
  const y = { left: signal(0), right: signal(0) };
  let lead: "left" | "right" = "left";
  const scrolled = (side: "left" | "right", offset: number) => {
    y[side].set(offset);
    if (side !== lead || !paired()) return;
    const [a, b] = pairs();
    pages[side === "left" ? "right" : "left"]?.scrollTo({ y: Math.max(0, side === "left" ? across(offset, a, b) : across(offset, b, a)), animated: false });
  };
  /** 换了一整段或者粘贴时，光标跳到最后也不跟过去，从头看起。 */
  let quiet = 0;
  const hush = () => (quiet = Date.now() + 300);
  const follow = (at: { origin: { y: number }; size: { height: number } }) => {
    if (Date.now() < quiet) return;
    lead = "left";
    const [start, end] = [at.origin.y - top, at.origin.y + at.size.height + top];
    const now = y.left();
    if (start < now) pages.left?.scrollTo({ y: Math.max(0, start), animated: false });
    // 刚换行时这一页还没长高，等一下再滚
    else if (end > now + paper()) setTimeout(() => pages.left?.scrollTo({ y: end - paper(), animated: false }), 0);
  };
  /**
   * 滚轮停在输入框上：输入框自己没有可滚的，外面那页不一定收得到。先看一眼它动没动，没动才替它滚，免得滚两倍。
   * 试出来一次就记住。
   */
  let native: boolean | undefined;
  const wheel = ({ delta, deltaMode }: { delta: { y: number }; deltaMode: "points" | "lines" }) => {
    const before = y.left();
    const next = Math.min(Math.max(0, before + delta.y * (deltaMode === "lines" ? LINE : 1)), leftTall() - paper());
    if (native || next === before) return;
    const roll = () => pages.left?.scrollTo({ y: next, animated: false });
    if (native === false) return roll();
    setTimeout(() => {
      native = y.left() !== before;
      if (!native) roll();
    }, 50);
  };
  const leftTall = () => Math.max(paper(), written() + LINE);

  const write = (value: string) => {
    if (Math.abs(value.length - text().length) > 8) hush();
    text.set(value);
    opened.set(null);
    if (!value.trim()) about(null);
  };
  const fresh = () => {
    write("");
    from.set("");
    left?.focus();
  };
  const swap = () => {
    const one = ready();
    if (!one) return;
    about(null);
    write(one.text);
    from.set("");
    to.set(reach(engine(), listed(one.from)));
  };
  const show = (entry: Entry) => {
    const engines = now().engines;
    const by = engines.includes(entry.engine) ? entry.engine : (engines[0] ?? "system");
    hush();
    from.set("");
    to.set(listed(entry.target));
    only.set(by);
    given = { typed: entry.text.trim(), way: wayOf(), answers: { [by]: finished(entry.text.trim(), { from: entry.source, to: entry.target, text: entry.made }) } };
    text.set(entry.text);
    about(entry);
    opened.set(entry.id);
    pages.left?.scrollTo({ y: 0, animated: false });
    pages.right?.scrollTo({ y: 0, animated: false });
  };
  const mark = async (entry: Entry, on: boolean) => {
    await star(entry.id, on);
    if (current()?.id === entry.id) current.set({ ...current()!, starred: Number(on) });
  };
  const save = async () => {
    const [entry, one, by] = [current(), ready(), engine()];
    if (entry && isStarred(entry, one?.text)) return mark(entry, false);
    if (entry && isStarred({ ...entry, starred: 1 }, one?.text)) return mark(entry, true);
    if (one && by) current.set(await keep(text().trim(), by, one, () => null, 1));
  };
  // 小窗里收藏、取消了同一条，这边的星也跟着变
  effect(() => {
    version();
    const id = untracked(current)?.id;
    if (id) void read(id).then((entry) => {
      const mine = untracked(current);
      if (entry && mine?.id === id && mine.starred !== entry.starred) current.set({ ...mine, starred: entry.starred });
    }, () => {});
  });
  /** 全部收藏存成一个文件，存到哪由用户在系统的对话框里选。 */
  const saveStars = async (kind: "anki" | "csv") => {
    const all = await stars();
    const name = say("翻译收藏", "Starred translations");
    const done = kind === "anki"
      ? await files.save(`${name}.txt`, ankiOf(all))
      : await files.save(`${name}.csv`, csvOf(all, [say("原文", "Original"), say("译文", "Translation"), say("原文语言", "From"), say("译文语言", "To")]));
    if (!done) return;
    saving.set(false);
    toast(say(`已导出 ${all.length} 条收藏`, `Starred translations exported: ${all.length}`));
  };
  const drop = async (entry: Entry) => {
    opened.set(null);
    about(null);
    await forget(entry.id);
  };
  const copy = () => void perform(async () => {
    // 没翻完的也能拿走已经出来的
    const one = shown();
    if (one?.text && !going()) await copyText(one.text);
  });
  /** 文字文件填进左页，图片交给“翻译图片里的字”。 */
  const dropped = (path: string) => perform(async () => {
    over.set(false);
    if (PICTURES.test(path)) return props.picture(path);
    // 太大的、不是文字的不读
    const [file] = await files.info([path]);
    const words = file && !file.gone && !file.folder && file.size <= 2_000_000 ? await files.read(path).catch((error: unknown) => { if ((error as AtlasError).detail === "notText") return null; throw error; }) : null;
    if (words === null) return toast(say("此文件中没有可读取的文字", "There’s no readable text in this file"), true);
    about(null);
    write(words);
  });
  const setup = () => openWindow("prefs");
  const halt = () => engine() && stop(engine()!);
  effect(() => { text(); untracked(() => hot.set(null)); });

  const always = { when: "always", scope: "window" } as const;
  keymap.bind("mod+n", fresh, always);
  keymap.bind("mod+f", () => box?.focus(), always);
  keymap.bind("mod+enter", copy, always);
  keymap.bind("mod+shift+s", swap, always);
  keymap.bind("mod+.", halt, always);
  for (const n of [1, 2, 3]) keymap.bind(`mod+${n}`, () => { const one = now().engines[n - 1]; if (one) only.set(one); }, always);
  keymap.bind("escape", () => (picking() ? picking.set(null) : clearing() ? clearing.set(false) : saving() ? saving.set(false) : query.set("")), always);

  /** 中缝往里暗一点，像真的折过。 */
  const fold = (towards: string) => `linear-gradient(${towards}, rgba(0, 0, 0, ${look().dark ? 0.22 : 0.07}), rgba(0, 0, 0, 0))`;
  const reading = (one: string) => one !== "" && speaking() === one;
  const status = () => doing(shown(), say(`${nameOf(engine()!)}要求稍候，即将自动重试`, `${nameOf(engine()!)} asked to wait. Retrying soon`));

  return (
    <View class={look().font} style={{ flex: 1, flexDirection: "row" }}>
      <View style={{ width: 236, backgroundColor: look().theme === "system" ? "transparent" : look().colors.fill }}>
        <TitleBar style={{ height: BAR }} />
        <View style={{ paddingHorizontal: 12, paddingBottom: 8, gap: 8 }}>
          <SearchBox handle={(node) => (box = node)} label={say("搜索历史", "Search history")} value={query()} onChange={query.set} />
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Segments label={say("显示", "Show")} value={starred() ? "starred" : "all"} options={[{ value: "all", title: say("全部", "All") }, { value: "starred", title: say("收藏", "Starred") }]} onChange={(v) => { starred.set(v === "starred"); clearing.set(false); saving.set(false); }} />
            <View style={{ flex: 1 }} />
            <If when={!starred() && !query().trim() && entries()?.some((e) => !e.starred)}><Act bare symbol="trash" title={say("清空历史", "Clear history")} onPress={() => clearing.set(!clearing())} /></If>
            <If when={starred() && !query().trim() && entries()?.length}><Act bare symbol="square.and.arrow.up" title={say("导出收藏", "Export starred")} onPress={() => saving.set(!saving())} /></If>
          </View>
          <If when={saving()}>
            <View style={{ padding: 12, gap: 10, borderRadius: 12, backgroundColor: page().water }}>
              <Text style={{ fontSize: 12, lineHeight: 18, color: page().text }}>{say("将全部收藏导出为一个文件。用于 Anki 时，在 Anki 的“文件”菜单中选择“导入”", "Exports everything you’ve starred to one file. For Anki, choose Import from its File menu")}</Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                <Act strong title={say("用于 Anki", "For Anki")} onPress={() => perform(() => saveStars("anki"))} />
                <Act title={say("CSV 表格", "CSV")} onPress={() => perform(() => saveStars("csv"))} />
              </View>
            </View>
          </If>
          <If when={clearing()}>
            <View style={{ padding: 12, gap: 10, borderRadius: 12, backgroundColor: page().water }}>
              <Text style={{ fontSize: 12, lineHeight: 18, color: page().text }}>{say("将删除所有未收藏的记录，已收藏的会保留", "Deletes everything you haven’t starred. Starred ones are kept")}</Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                <Act strong title={say("清空", "Clear")} onPress={() => perform(async () => {
                  clearing.set(false);
                  opened.set(null);
                  if (!current()?.starred) about(null);
                  await clear();
                })} />
                <Act title={say("取消", "Cancel")} onPress={() => clearing.set(false)} />
              </View>
            </View>
          </If>
          <If when={!now().history}><Text style={{ paddingHorizontal: 4, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("历史已关闭，新的翻译不会保存", "History is off, so new translations aren’t kept")}</Text></If>
        </View>
        <If when={entries()?.length} else={
          <If when={entries() !== undefined && (now().history || query() || starred())}>
            <Text style={{ paddingTop: 28, paddingHorizontal: 20, fontSize: 12, lineHeight: 18, textAlign: "center", color: page().sub }}>
              {query().trim() ? say(`没有找到“${query().trim()}”`, `No results for “${query().trim()}”`) : starred() ? say("点击星标收藏，清空历史时会保留", "Star a translation to keep it when you clear the history") : say("翻译记录会显示在这里", "Your translations appear here")}
            </Text>
          </If>
        }>
          <List each={entries() ?? []} keyExtractor={(entry) => entry.id} estimatedItemSize={60} role="listbox" style={{ flex: 1 }}>
            {(entry) => <Past entry={entry()} on={opened() === entry().id} open={() => show(entry())} mark={() => perform(() => mark(entry(), !entry().starred))} drop={() => perform(() => drop(entry()))} />}
          </List>
        </If>
        <If when={gone().length}>
          <View role="alert" style={{ margin: 10, paddingLeft: 12, paddingRight: 6, height: 40, gap: 8, borderRadius: 12, flexDirection: "row", alignItems: "center", backgroundColor: page().water }}>
            <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().text }}>{say(`已删除 ${gone().length} 条`, gone().length === 1 ? "Deleted" : `Deleted ${gone().length}`)}</Text>
            <Act title={say("撤销", "Undo")} onPress={() => perform(restore)} />
          </View>
        </If>
      </View>

      <View style={{ flex: 1, backgroundColor: page().panel }}>
        <TitleBar style={{ height: BAR, paddingHorizontal: 20, alignItems: "center" }}>
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center" }}>
            <Tongue
              from label={say("原文语言", "Translate from")} value={from()} auto={say("自动识别", "Detect")}
              title={source() ? languageOf(source()) : say("自动识别", "Detect")} note={source() && !from() ? say("自动识别", "detected") : undefined}
              open={picking() === "from"} toggle={(open) => picking.set(open ? "from" : null)} choose={from.set}
            />
          </View>
          <Act bare symbol="arrow.left.arrow.right" title={say("交换语言", "Swap languages")} disabled={!ready() || !ready()!.from} onPress={swap} />
          <View style={{ flex: 1, gap: 8, flexDirection: "row", alignItems: "center", justifyContent: "flex-end" }}>
            <Tongue
              label={say("译文语言", "Translate to")} value={to()} auto={say(`自动，${languageOf(now().mine)}和${languageOf(now().other)}互译`, `Automatic, ${languageOf(now().mine)} or ${languageOf(now().other)}`)}
              title={target() ? languageOf(target()) : say("自动", "Automatic")}
              open={picking() === "to"} toggle={(open) => picking.set(open ? "to" : null)} choose={to.set}
            />
            <View style={{ flex: 1 }} />
            <Act bare symbol="slider.horizontal.3" title={say("翻译设置", "Translation settings")} onPress={setup} />
            <Tune />
          </View>
        </TitleBar>

        <View style={{ flex: 1, marginHorizontal: 20, marginBottom: 20, flexDirection: "row", borderRadius: 12, boxShadow: `0 10px 30px rgba(0, 0, 0, ${look().dark ? 0.35 : 0.1})` }}>
          <View
            onFileDragEnter={() => over.set(true)} onFileDragLeave={() => over.set(false)} onFileDrop={({ uris }) => uris[0] && void dropped(here.pathOf(uris[0]))}
            onMouseEnter={() => (lead = "left")} onMouseLeave={() => hot.set(null)}
            style={{ flex: 1, overflow: "hidden", borderTopLeftRadius: 12, borderBottomLeftRadius: 12, backgroundColor: page().water }}
          >
            <View style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: 26, backgroundImage: fold("270deg") }} />
            <View style={{ flex: 1 }} onLayout={({ bounds }) => paper.set(bounds.size.height)}>
              <Scroll testID="left" ref={(node) => (pages.left = node)} scrollEventThrottle={16} onScroll={({ offset }) => scrolled("left", offset.y)} style={{ flex: 1 }}>
                <View onWheel={wheel} onMouseMove={({ position }) => point(0, position.y)} style={{ height: leftTall() }}>
                  <Lines top={top} height={leftTall()} y={y.left()} view={paper()} />
                  <If when={paired()}><Marks parts={blocks().map((block) => ({ text: block.raw, gap: block.gap }))} top={top + LINE * (/^\n*/.exec(text())![0].length)} on={litLeft} tops={tops.left.set} /></If>
                  <Input
                    testID="text"
                    ref={(node) => (left = node)}
                    multiline
                    autoFocus
                    autoCorrect={false}
                    autoCapitalize="none"
                    scrollbar={false}
                    accessibilityLabel={say("原文", "Original")}
                    placeholder={say("输入文字，停顿后自动翻译", "Type something. It translates when you pause")}
                    value={text()}
                    onChange={({ value }) => write(value)}
                    onCaretMove={({ bounds }) => follow(bounds)}
                    onContentSizeChange={({ size }) => written.set(size.height)}
                    style={{ height: leftTall(), paddingHorizontal: EDGE, paddingVertical: top, ...ink, color: page().text, placeholderColor: page().sub }}
                  />
                </View>
              </Scroll>
            </View>
            <Foot>
              <Act title={say("新建页面", "New page")} disabled={!text()} onPress={fresh} />
              <If when={text().trim()}><Act bare symbol={reading(text().trim()) ? "stop.fill" : "speaker.wave.2"} title={reading(text().trim()) ? say("停止朗读", "Stop reading") : say("朗读原文", "Read original aloud")} onPress={() => perform(() => speak(text().trim(), source()))} /></If>
              <View style={{ flex: 1, alignItems: "flex-end" }}>
                <If when={breaks()} else={<Text style={{ fontSize: 12, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{text() ? say(`${text().length} 个字符`, `${text().length} characters`) : ""}</Text>}>
                  <View role="button" accessibilityLabel={now().join ? say("已合并断行，点击可按原样翻译", "Broken lines were joined. Click to translate them as they were") : say("合并断行", "Join broken lines")} onPress={() => void perform(() => change({ join: !now().join }))} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 26, maxWidth: "100%", paddingHorizontal: 9, borderRadius: 13, justifyContent: "center" }}>
                    <Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{now().join ? say(`已合并 ${breaks()} 处断行`, `Line breaks joined: ${breaks()}`) : say(`合并 ${breaks()} 处断行`, `Join line breaks: ${breaks()}`)}</Text>
                  </View>
                </If>
              </View>
            </Foot>
            <If when={over()}><View style={{ pointerEvents: "none", position: "absolute", left: 8, right: 8, top: 8, bottom: 8, borderRadius: 10, borderWidth: 2, borderStyle: "dashed", borderColor: accent(), backgroundColor: fade(accent(), 0.08), alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 14, fontWeight: 600, color: page().text }}>{say("松手即可翻译，支持图片", "Drop to translate. Images work too")}</Text></View></If>
          </View>
          <View style={{ width: 1, backgroundColor: page().shore }} />
          <View onMouseEnter={() => (lead = "right")} onMouseLeave={() => hot.set(null)} style={{ flex: 1, overflow: "hidden", borderTopRightRadius: 12, borderBottomRightRadius: 12, backgroundColor: page().water }}>
            <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 26, backgroundImage: fold("90deg") }} />
            <If when={many()}>
              <View style={{ height: LINE * 1.5, paddingTop: 14, paddingHorizontal: EDGE - 8, flexDirection: "row" }}>
                <Segments label={say("选择引擎", "Engine")} value={engine()!} options={now().engines.map((value) => ({ value, title: brief(nameOf(value)) }))} onChange={(v) => only.set(v)} />
              </View>
            </If>
            <Scroll testID="right" ref={(node) => (pages.right = node)} scrollEventThrottle={16} onScroll={({ offset }) => scrolled("right", offset.y)} style={{ flex: 1 }}>
              <View onLayout={({ bounds }) => tall.set(bounds.size.height)} onMouseMove={({ position }) => point(1, position.y)} style={{ minHeight: paper() - (many() ? LINE * 1.5 : 0), paddingHorizontal: EDGE, paddingTop: madeTop(), paddingBottom: top }}>
                <Lines top={madeTop()} height={tall()} y={y.right()} view={paper()} />
                <If when={paired()}><Marks parts={rows()} top={madeTop()} on={lit} tops={tops.right.set} /></If>
                <If when={engine()} else={
                  <View style={{ paddingTop: 6, gap: 12, alignItems: "flex-start" }}>
                    <Text style={{ ...ink, color: page().sub }}>{say("尚未开启任何引擎", "No engine is on")}</Text>
                    <Act strong title={WINDOWS ? say("使用离线翻译", "Use offline translation") : say("使用系统翻译", "Use macOS translation")} onPress={() => perform(() => change({ engines: ["system"] }))} />
                  </View>
                }>
                  <Text testID="made" style={{ userSelect: "text", ...ink, color: shown()?.text ? page().text : shown()?.old ? fade(page().text, 0.35) : page().sub }}>
                    {!text().trim() ? say("译文会显示在这里", "The translation appears here") : shown()?.text || shown()?.old || (going() || !shown() ? status() : "")}
                    <If when={going() && shown()?.text}><Text style={{ color: accent() }}>▍</Text></If>
                  </Text>
                </If>
                <If when={entry()}>{(found) => <View style={{ marginTop: LINE }}><Meaning entry={found()} color={page().text} sub={page().sub} line={LINE} /></View>}</If>
                <If when={shown()?.state === "failed" || shown()?.state === "stopped"}><Margin answer={shown()!} ways={{ again: (more) => again(engine()!, more), setup, pick: picking.set }} /></If>
                <If when={!entry() && ready()?.from ? ready() : undefined}>{(answer) => <Check source={text().trim()} answer={answer()} engine={engine()!} setup={setup} />}</If>
              </View>
            </Scroll>
            <Foot>
              <If when={going()} else={<Act strong title={say("复制", "Copy")} symbol="doc.on.doc" disabled={!shown()?.text} onPress={copy} />}><Act title={say("停止", "Stop")} symbol="stop.fill" onPress={halt} /></If>
              <Act bare symbol={reading(ready()?.text ?? "") ? "stop.fill" : "speaker.wave.2"} title={reading(ready()?.text ?? "") ? say("停止朗读", "Stop reading") : say("朗读译文", "Read translation aloud")} disabled={!ready()} onPress={() => perform(() => speak(ready()!.text, ready()!.to))} />
              <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{going() && (shown()?.text || shown()?.old) ? status() : ""}</Text>
              <Act bare symbol={marked() ? "star.fill" : "star"} title={marked() ? say("取消收藏", "Unstar") : say("收藏", "Star")} on={marked()} disabled={!ready()} onPress={() => perform(save)} />
            </Foot>
          </View>
        </View>
      </View>
    </View>
  );
}

function Foot(props: { children: JSX.Element | JSX.Element[] }) {
  return <View style={{ height: 52, paddingHorizontal: EDGE - 8, gap: 8, flexDirection: "row", alignItems: "center" }}>{props.children}</View>;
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
        <If when={props.on}><Act bare symbol="trash" title={say("删除此条", "Delete this entry")} onPress={props.drop} /></If>
        <Act bare symbol={entry().starred ? "star.fill" : "star"} on={entry().starred === 1} title={entry().starred ? say("取消收藏", "Unstar") : say("收藏", "Star")} onPress={props.mark} />
      </View>
    </View>
  );
}
