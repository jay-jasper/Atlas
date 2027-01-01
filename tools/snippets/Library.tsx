// 片段库：打开是一张对照表，左边打什么、右边变成什么。点一条，表收窄，编辑从右边出来。
import { accent, Act, AtlasError, BAR, Desk, fade, files, Nothing, page, perform, say, SearchBox, SideHead, SideItem, Symbol, toast, Toggle, Tune } from "atlas-sdk";
import { computed, createMotion, effect, type InputRef, type JSX, keymap, List, type ListRef, type PressEvent, resource, Scroll, signal, Storage, Text, type TextStyle, View } from "nsh";
import { Input, TitleBar } from "nsh/base";
import { Editor, loadDeclined, unsaved, watchApps, write } from "./Editor";
import { Habits } from "./Habits";
import { readFile, TYPES } from "./imports";
import { pause, paused, pauseNote } from "./pause";
import { glimpse, Pieces, piecesOf } from "./Pieces";
import { Start } from "./Start";
import { allTags, alive, belongs, bring, byId, type Draft, EMPTY, erase, everything, KEPT_DAYS, matching, pinAll, prepare, recover, removeAll, settle, type Snippet, sort, tagAll, tagsOf } from "./store";
import { lately } from "./words";

const SHELVES = ["all", "used", "pinned", "keyword"] as const;
const SYMBOLS: Record<string, string> = { all: "text.quote", used: "clock", pinned: "pin", keyword: "keyboard", deleted: "trash" };
const nameOf = (shelf: string) =>
  ({ all: say("全部", "All"), used: say("最近用过", "Recently used"), pinned: say("置顶", "Pinned"), keyword: say("有缩写", "With a keyword"), deleted: say("最近删除", "Recently deleted") })[shelf] ?? shelf.slice(1);
const titleOf = (s: Snippet) => s.name || say("未命名", "Untitled");

/** 底下浮着的一句话，带一件能做的事。 */
interface Offer {
  text: string;
  title: string;
  run: () => Promise<unknown>;
  /** 是撤销，按 `⌘Z` 也行。 */
  undo?: boolean;
}

/** 第一次用的那几步走过了。 */
const MET = "met";
export function Library(props: { /** 一打开就到设置（`settings`），或者打开哪一条。 */ at?: string; /** 放进大窗口下面的那个应用。 */ insert: (id: string) => Promise<void>; copy: (draft: Draft) => Promise<void>; exportAll: () => Promise<void> }) {
  watchApps();
  void loadDeclined();
  const shelf = signal(props.at === "settings" ? "settings" : "all");
  const text = signal("");
  /** 选中的几条。一打开没有，用户点了或者按了方向键才有。 */
  const marked = signal<string[]>([]);
  /** 右边正在改的那条。 */
  const opened = signal<string | null>(null);
  const aim = signal<"keyword" | "body" | undefined>(undefined);
  const open = (id: string | null, at?: "keyword" | "body") => {
    aim.set(at);
    marked.set(id ? [id] : []);
    opened.set(id);
  };
  if (props.at && props.at !== "settings") open(props.at);
  /** 没在改、也没选几条，表就铺满。 */
  const wide = () => opened() === null && marked().length < 2;
  let list: ListRef | undefined;
  /** 一条片段都没有的人第一次打开；读到以前先当用过，免得闪一下。 */
  const fresh = signal(false);
  void Promise.all([Storage.getItem(MET), prepare()]).then(([met]) => fresh.set(met === null && !everything().length), () => {}); // 读不出来，工具自己会说
  const started = () => {
    fresh.set(false);
    void Storage.setItem(MET, "yes");
  };
  const offer = signal<Offer | null>(null);
  let box: InputRef | undefined;
  const found = resource(() => ({ text: text(), all: everything() }), (q) => matching(q.text));
  /** 正在改的那条不能边写边跳，所以换一格以前，已经排好的顺序不动。 */
  let order: string[] = [];
  let sorted = "";
  const rows = computed(() => {
    const key = `${shelf()}\n${text()}`;
    if (key !== sorted) [sorted, order] = [key, []];
    const hits = text().trim() ? found() : null;
    const place = (s: Snippet) => order.indexOf(s.id);
    const now = everything().filter((s) => belongs(s, shelf()) && (!hits || hits.has(s.id)))
      .sort((a, b) => b.pinned - a.pinned || place(a) - place(b) || (shelf() === "used" ? b.used - a.used : 0));
    order = now.map((s) => s.id);
    return now;
  });
  const count = (one: string) => everything().filter((s) => belongs(s, one)).length;
  const go = (next: string) => {
    shelf.set(next);
    open(null);
    offer.set(null);
  };
  const create = async (body = "") => {
    if (shelf() === "deleted" || shelf() === "settings") shelf.set("all");
    text.set("");
    if (fresh()) started();
    const id = crypto.randomUUID();
    if (body) await write(id, { ...EMPTY, body });
    open(id, body ? "keyword" : "body");
  };
  const twin = async (draft: Draft) => {
    const id = crypto.randomUUID();
    await write(id, { ...draft, name: `${settle(draft).name} 2`, keyword: "" });
    open(id);
  };
  const drop = async (ids: string[]) => {
    open(null);
    for (const id of ids) unsaved.delete(id);
    const gone = ids.flatMap((id) => byId(id) ?? []);
    if (!gone.length) return;
    await removeAll(gone.map((s) => s.id));
    const what = gone.length > 1 ? say(`${gone.length} 条`, `${gone.length} snippets`) : say(`“${titleOf(gone[0]!)}”`, `“${titleOf(gone[0]!)}”`);
    offer.set({
      text: say(`已删除${what}，${KEPT_DAYS} 天内可恢复`, `Deleted ${what}. Recoverable for ${KEPT_DAYS} days`), title: say("撤销", "Undo"), undo: true,
      run: async () => { for (const s of gone) await recover(s); },
    });
  };
  const press = (id: string, event: PressEvent) => {
    if (event.modifiers.platform || event.modifiers.control) {
      opened.set(null);
      return marked.update((all) => (all.includes(id) ? all.filter((one) => one !== id) : [...all, id]));
    }
    if (event.modifiers.shift && marked().length) {
      opened.set(null);
      const all = rows().map((s) => s.id);
      const [a, b] = [all.indexOf(marked()[0]!), all.indexOf(id)].sort((x, y) => x - y) as [number, number];
      return marked.set(all.slice(Math.max(a, 0), b + 1));
    }
    if (fresh()) started();
    open(id);
  };
  /** 上下走。正在改就接着改下一条，不然只换选中的。 */
  const step = (by: number) => {
    const all = rows();
    const now = all.findIndex((s) => s.id === marked().at(-1));
    const next = now < 0 ? 0 : now + by;
    const one = all[next];
    if (!one || shelf() === "settings") return;
    if (opened()) open(one.id);
    else marked.set([one.id]);
    list?.scrollToIndex({ index: next, viewPosition: 0.5, animated: false });
  };
  /** 回车和 `⌘回车` 对谁做：选中的那条；刚搜完还没选，就是第一条。 */
  const chosen = () => (shelf() === "settings" ? undefined : marked().length === 1 ? byId(marked()[0]!) : !marked().length && text().trim() ? rows()[0] : undefined);
  const tag = (ids: string[], name: string) => perform(async () => {
    await tagAll(ids, name);
    toast(say(`已添加标签“${name}”`, `Added the tag “${name}”`));
  });
  const carried = (id: string) => (marked().includes(id) ? marked() : [id]);
  /** 窗口开久了，Atlas 不让工具弹选文件的窗口，要告诉用户去哪做。 */
  const withFiles = (command: string, run: () => Promise<unknown>) => perform(async () => {
    try {
      await run();
    } catch (error) {
      if (!(error instanceof AtlasError) || error.code !== "denied") throw error;
      toast(say(`目前无法打开文件选择窗口，请在 Atlas 中搜索“${command}”`, `Can’t open a file dialog right now. Search for “${command}” in Atlas`), true);
    }
  });
  const load = async () => {
    const file = await files.open(TYPES);
    if (!file) return;
    let all;
    try {
      all = readFile(file);
    } catch {
      return toast(say(`无法读取 ${file.name}`, `Couldn’t read ${file.name}`), true);
    }
    const fresh = sort(all).filter((x) => x.verdict !== "exists").length;
    if (!fresh) return toast(all.length ? say("文件中的片段均已存在", "You already have all of these snippets") : say("此文件中没有片段", "No snippets in this file"));
    offer.set({
      text: say(`${file.name} 中有 ${fresh} 条新片段`, `${fresh} new in ${file.name}`) + (all.length > fresh ? say(`，${all.length - fresh} 条已存在`, `, ${all.length - fresh} already exist`) : ""),
      title: say("导入", "Import"),
      run: async () => {
        const n = await bring(all);
        go("all");
        toast(say(`已导入 ${n} 条`, `Snippets imported: ${n}`));
      },
    });
  };
  /** 做浮着的那句话里的事。 */
  const take = async () => {
    const now = offer();
    offer.set(null);
    await now?.run();
  };
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+f", () => box?.focus(), here);
  keymap.bind("mod+n", () => void perform(create), here);
  keymap.bind("escape", () => {
    const now = opened();
    if (offer()) return offer.set(null);
    // 回到整张表，刚改的那条还亮着
    if (now) return byId(now) ? opened.set(null) : open(null);
    return marked().length ? marked.set([]) : text.set("");
  }, here);
  const quiet = { when: "notEditing", scope: "window" } as const;
  keymap.bind("mod+a", () => {
    if (shelf() === "settings") return;
    opened.set(null);
    marked.set(rows().map((s) => s.id));
  }, quiet);
  keymap.bind("up", () => step(-1), { ...quiet, repeat: true });
  keymap.bind("down", () => step(1), { ...quiet, repeat: true });
  keymap.bind("backspace", () => shelf() === "settings" || shelf() === "deleted" || !marked().length || void perform(() => drop(marked())), quiet);
  effect(() => {
    if (offer()?.undo) keymap.bind("mod+z", () => void perform(take), quiet);
  });
  const enter = () => {
    const one = chosen();
    if (one) open(one.id);
  };
  // 正在改的时候，这两个键归编辑页
  effect(() => {
    if (opened()) return;
    keymap.bind("enter", enter, { ...quiet, overFocused: "pointer" });
    keymap.bind("mod+enter", () => {
      const one = chosen();
      if (one && one.deleted === null) void perform(() => props.insert(one.id));
    }, here);
  });

  const pickFile = () => withFiles(say("导入文字片段", "Import snippets"), load);
  const save = () => withFiles(say("导出文字片段", "Export snippets"), props.exportAll);
  /** 表里一条都没有。 */
  const Empty = () => {
    const word = () => text().trim();
    return (
      <If when={wide()} else={<Text style={{ paddingTop: 48, paddingHorizontal: 24, fontSize: 13, lineHeight: 20, textAlign: "center", color: page().sub }}>{word() ? say(`没有找到“${word()}”`, `No results for “${word()}”`) : say("这里还没有片段", "No snippets here")}</Text>}>
        {word() ? (
          <Nothing symbol="magnifyingglass" title={say(`没有找到“${word()}”`, `No results for “${word()}”`)}>
            <Act strong title={say("用这段文字新建片段", "New snippet from this text")} onPress={() => perform(() => create(word()))} />
          </Nothing>
        ) : shelf() === "deleted" ? <Nothing symbol="trash" title={say("没有已删除的片段", "No deleted snippets")} note={say(`已删除的片段会在此保留 ${KEPT_DAYS} 天`, `Deleted snippets stay here for ${KEPT_DAYS} days`)} />
          : alive().length ? <Nothing symbol={SYMBOLS[shelf()] ?? "number"} title={say("这里还没有片段", "No snippets here")} />
          : (
            <Nothing symbol="text.quote" title={say("在这里保存常用文字", "Keep the text you type often")} note={say("例如地址、签名、常用回复。设置缩写后，在任意位置输入都会展开", "Addresses, signatures, replies. Give one a keyword and it expands anywhere you type")}>
              <Act strong title={say("新建片段", "New snippet")} onPress={() => perform(create)} />
              <Act title={say("从其他软件导入", "Import from another app")} onPress={pickFile} />
            </Nothing>
          )}
      </If>
    );
  };

  return (
    <Desk
      sideWidth={196}
      side={
        <>
          <View role="tablist" style={{ gap: 2 }}>
            <Each of={SHELVES}>
              {(one) => (
                <View canDrop={() => one() === "pinned"} onDrop={one() === "pinned" ? ({ value }) => void perform(() => pinAll(value as string[], true)) : undefined} class="rounded-lg data-drag-over:opacity-60">
                  <SideItem title={nameOf(one())} symbol={SYMBOLS[one()]} count={count(one())} on={shelf() === one()} onPress={() => go(one())} />
                </View>
              )}
            </Each>
          </View>
          <If when={allTags().length}>
            <SideHead>{say("标签", "Tags")}</SideHead>
            <Each of={allTags()} key={(one) => one}>
              {(one) => (
                <View onDrop={({ value }) => void tag(value as string[], one())} class="rounded-lg data-drag-over:opacity-60">
                  <SideItem title={one()} symbol="number" count={count(`#${one()}`)} on={shelf() === `#${one()}`} onPress={() => go(`#${one()}`)} />
                </View>
              )}
            </Each>
          </If>
          <View style={{ height: 14 }} />
          <SideItem title={nameOf("deleted")} symbol={SYMBOLS.deleted} count={count("deleted")} on={shelf() === "deleted"} onPress={() => go("deleted")} />
          <SideItem title={say("输入习惯", "Typing habits")} symbol="slider.horizontal.3" on={shelf() === "settings"} onPress={() => go("settings")} />
        </>
      }
      foot={
        <View style={{ paddingHorizontal: 10, paddingVertical: 4, gap: 4 }}>
          <View style={{ minHeight: 24, flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ flex: 1, fontSize: 13, color: page().text }}>{say("自动展开", "Auto-expand")}</Text>
            <Toggle bare label={say("自动展开", "Auto-expand")} value={!paused()} onChange={(on) => void perform(() => pause(on ? 0 : undefined))} />
          </View>
          <If when={paused()}><Text role="status" style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{pauseNote()}</Text></If>
        </View>
      }
    >
      <If when={shelf() !== "settings"} else={<Habits load={pickFile} save={save} />}>
        <If when={!fresh() || !wide()} else={<Start load={pickFile} done={started} />}>
          <View style={{ flex: 1, flexDirection: "row" }}>
            <View style={{ flexGrow: wide() ? 1 : 0, flexShrink: 0, flexBasis: wide() ? 0 : 272, borderRightWidth: wide() ? 0 : 1, borderColor: page().shore }}>
              <TitleBar style={{ height: BAR, paddingLeft: wide() ? 24 : 14, paddingRight: wide() ? 16 : 10, gap: wide() ? 10 : 6, alignItems: "center" }}>
                <View style={{ flex: 1 }}><View style={{ maxWidth: 420 }}><SearchBox handle={(node) => (box = node)} label={wide() ? say("搜索缩写、名称或内容", "Search by keyword, name or text") : say("搜索片段", "Search snippets")} value={text()} onChange={text.set} onSubmit={enter} /></View></View>
                <Act strong={wide()} bare={!wide()} symbol={wide() ? "plus" : "square.and.pencil"} title={say("新建", "New")} onPress={() => perform(create)} />
                <Tune />
              </TitleBar>
              <If when={rows().length} else={<Empty />}>
                <If when={wide()}><Heads gone={shelf() === "deleted"} /></If>
                <List ref={(node) => (list = node)} each={rows()} keyExtractor={(s) => s.id} estimatedItemSize={HIGH} role="listbox" style={{ flex: 1 }}>
                  {(s) => <Row snippet={s()} wide={wide()} on={marked().includes(s().id)} carried={carried(s().id)} press={(event) => press(s().id, event)} aim={() => open(s().id, "keyword")} />}
                </List>
                <If when={wide() && shelf() !== "deleted"}>
                  <Text style={{ opacity: offer() ? 0 : 1, paddingVertical: 9, paddingHorizontal: 26, fontSize: 12, numberOfLines: 1, color: page().sub }}>{say("↩ 打开，⌘↩ 插入到之前的应用。拖到左侧的标签上可添加标签", "↩ to open, ⌘↩ to insert into the app you came from. Drag onto a tag to add it")}</Text>
                </If>
              </If>
            </View>
            <If when={!wide()}>
              <Slide>
                <Each of={opened() ? [opened()!] : []} key={(id) => id}>
                  {(id) => (
                    <If when={byId(id())?.deleted ?? null} else={<Editor id={id()} aim={aim()} copy={props.copy} insert={props.insert} twin={twin} drop={(one) => drop([one])} open={open} back={() => opened.set(null)} />}>
                      <Gone id={id()} offer={offer.set} close={() => open(null)} />
                    </If>
                  )}
                </Each>
                <If when={marked().length > 1}><Many ids={marked()} gone={shelf() === "deleted"} drop={drop} offer={offer.set} close={() => open(null)} /></If>
              </Slide>
            </If>
          </View>
        </If>
      </If>
      <If when={offer()}>
        {(now) => (
          <View style={{ position: "absolute", left: 20, right: 20, bottom: 18, alignItems: "center" }}>
            <View role="status" style={{ maxWidth: "100%", height: 44, paddingLeft: 18, paddingRight: 8, gap: 8, borderRadius: 22, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: "0 8px 28px rgba(0, 0, 0, 0.24)" }}>
              <Text style={{ flexShrink: 1, marginRight: 6, fontSize: 13, numberOfLines: 1, color: page().text }}>{now().text}</Text>
              <Act strong title={now().title} onPress={() => perform(take)} />
              <Act bare symbol="xmark" title={say("关闭", "Dismiss")} onPress={() => offer.set(null)} />
            </View>
          </View>
        )}
      </If>
    </Desk>
  );
}

/** 选了几条：一起加标签、置顶、删除；在“最近删除”里是找回和彻底删除。 */
function Many(props: { ids: string[]; gone: boolean; drop: (ids: string[]) => Promise<void>; offer: (offer: Offer) => void; close: () => void }) {
  const tag = signal("");
  const all = () => props.ids.flatMap((id) => byId(id) ?? []);
  const pinned = () => all().every((s) => s.pinned === 1);
  const add = () => perform(async () => {
    if (!tag().trim()) return;
    await tagAll(props.ids, tag());
    toast(say(`已添加标签“${tag().trim()}”`, `Added the tag “${tag().trim()}”`));
    tag.set("");
  });
  return (
    <View style={{ flex: 1 }}>
      <TitleBar style={{ height: BAR }} />
      <View style={{ paddingHorizontal: 32, paddingTop: 6, gap: 18 }}>
        <Text role="header" style={{ fontSize: 24, fontWeight: 700, color: page().text }}>{say(`已选择 ${props.ids.length} 条`, `${props.ids.length} selected`)}</Text>
        <View style={{ gap: 6 }}>
          <Each of={all().slice(0, 8)} key={(s) => s.id}>{(s) => <Text style={{ fontSize: 13, numberOfLines: 1, color: page().sub }}>{titleOf(s())}</Text>}</Each>
          <If when={all().length > 8}><Text style={{ fontSize: 13, color: page().sub }}>{say(`还有 ${all().length - 8} 条`, `And ${all().length - 8} more`)}</Text></If>
        </View>
        <If when={!props.gone} else={
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Act strong title={say("恢复", "Restore")} onPress={() => perform(async () => {
              const list = all();
              props.close();
              for (const s of list) await recover(s);
            })} />
            <Act title={say("彻底删除", "Delete permanently")} onPress={() => {
              const ids = props.ids;
              props.offer({ text: say(`彻底删除这 ${ids.length} 条？此操作无法撤销`, `Permanently delete these ${ids.length}? This can’t be undone`), title: say("彻底删除", "Delete permanently"), run: async () => { props.close(); await erase(...ids); } });
            }} />
          </View>
        }>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Input testID="tag-all" autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("为所选片段添加标签", "Add tag to selected snippets")} placeholder={say("为所选片段添加标签", "Add tag to selected snippets")} value={tag()} onChange={({ value }) => tag.set(value)} onSubmit={add} style={{ width: 220, height: 30, paddingHorizontal: 12, borderRadius: 15, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }} />
            <Act title={say("添加", "Add")} disabled={!tag().trim()} onPress={add} />
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Act title={pinned() ? say("取消置顶", "Unpin") : say("置顶", "Pin")} symbol="pin" onPress={() => perform(() => pinAll(props.ids, !pinned()))} />
            <Act title={say(`删除 ${props.ids.length} 条`, `Delete ${props.ids.length}`)} symbol="trash" onPress={() => perform(() => props.drop(props.ids))} />
          </View>
        </If>
      </View>
    </View>
  );
}

const HIGH = 48;
/** 全表和收窄以后是同一行，高度一样，收窄时列表就停在原处。 */
function Row(props: { snippet: Snippet; wide: boolean; on: boolean; carried: string[]; press: (event: PressEvent) => void; aim: () => void }) {
  const s = () => props.snippet;
  const pieces = computed(() => glimpse(s()));
  const result = (size: number) => (
    <Text style={{ flex: props.wide ? 3 : undefined, minWidth: 0, fontSize: size, numberOfLines: 1, color: props.wide ? page().text : page().sub }}>
      <If when={pieces().length} else={say("暂无内容", "No text yet")}><Pieces of={pieces()} /></If>
    </Text>
  );
  const name = () => (
    <Text style={{ flexShrink: 1, fontSize: 13, fontWeight: props.wide ? 400 : 600, numberOfLines: 1, color: props.wide ? page().sub : page().text }}>{titleOf(s())}</Text>
  );
  const pinned = () => <If when={s().pinned}><Symbol name="pin.fill" size={9} color={page().sub} /></If>;
  return (
    <View style={{ height: HIGH, paddingHorizontal: props.wide ? 14 : 8, paddingVertical: 1 }}>
      <View
        role="option"
        accessibilityLabel={titleOf(s())}
        accessibilityState={{ selected: props.on }}
        onPress={props.press}
        dragValue={s().deleted === null ? props.carried : undefined}
        dragPreview={<View style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: page().water, boxShadow: "0 6px 18px rgba(0, 0, 0, 0.24)" }}><Text style={{ maxWidth: 200, fontSize: 13, numberOfLines: 1, color: page().text }}>{props.carried.length > 1 ? say(`${props.carried.length} 条`, `${props.carried.length} snippets`) : titleOf(s())}</Text></View>}
        hoverStyle={props.on ? undefined : { backgroundColor: page().selected }}
        style={{ flex: 1, paddingHorizontal: 12, borderRadius: 9, justifyContent: "center", backgroundColor: props.on ? fade(accent(), 0.18) : "transparent" }}
      >
        <If when={props.wide} else={
          <View style={{ gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {name()}
              <View style={{ flex: 1 }} />
              {pinned()}
              <If when={s().keyword}><Text style={{ maxWidth: 110, fontSize: 12, fontWeight: 600, fontFamily: "ui-monospace", numberOfLines: 1, color: accent() }}>{s().keyword}</Text></If>
            </View>
            {result(12)}
          </View>
        }>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
            <View style={{ width: KEY, flexDirection: "row" }}>
              <If when={s().keyword} else={
                <If when={s().deleted === null}>
                  <View role="button" accessibilityLabel={say(`为“${titleOf(s())}”添加缩写`, `Add a keyword to “${titleOf(s())}”`)} onPress={props.aim} hoverStyle={{ backgroundColor: page().shore }} style={{ height: 24, marginLeft: -8, paddingHorizontal: 8, borderRadius: 7, justifyContent: "center" }}>
                    <Text style={{ fontSize: 12, color: page().sub }}>{say("＋ 缩写", "+ Keyword")}</Text>
                  </View>
                </If>
              }>
                <Text style={{ fontSize: 15, fontWeight: 600, fontFamily: "ui-monospace", numberOfLines: 1, color: accent() }}>{s().keyword}</Text>
              </If>
            </View>
            {result(14)}
            <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>{name()}{pinned()}</View>
            <Text style={{ width: LATELY, fontSize: 12, numberOfLines: 1, textAlign: "right", color: page().sub }}>{lately(s())}</Text>
          </View>
        </If>
      </View>
    </View>
  );
}
const [KEY, LATELY] = [124, 74];

/** 表头，告诉人左边打什么、右边变成什么。 */
function Heads(props: { gone: boolean }) {
  const head = (text: string, style: TextStyle) => <Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub, ...style }}>{text}</Text>;
  return (
    <View style={{ height: 28, marginHorizontal: 26, gap: 16, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderColor: page().shore }}>
      {head(say("输入", "You type"), { width: KEY })}
      {head(say("展开为", "You get"), { flex: 3, minWidth: 0 })}
      {head(say("名称", "Name"), { flex: 1, minWidth: 0 })}
      {head(props.gone ? "" : say("上次使用", "Last used"), { width: LATELY, textAlign: "right" })}
    </View>
  );
}

/** 编辑页从右边滑出来；换一条时不滑。系统设了减少动态就直接出现。 */
function Slide(props: { children?: JSX.Element }) {
  const motion = createMotion({ enter: { keyframes: { opacity: [0, 1], translateX: [28, 0] }, duration: 180, easing: "easeOut" } });
  return <View style={{ flex: 1, ...motion.style }}>{props.children}</View>;
}

/** 最近删除里的一条，只能看、找回或者彻底删掉。 */
function Gone(props: { id: string; offer: (offer: Offer) => void; close: () => void }) {
  const s = () => byId(props.id);
  return (
    <View style={{ flex: 1 }}>
      <TitleBar style={{ height: BAR, paddingLeft: 32, paddingRight: 14, gap: 8, alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{say("已删除", "Deleted")}</Text>
        <Act title={say("彻底删除", "Delete permanently")} onPress={() => props.offer({
          text: say("彻底删除后无法恢复", "This can’t be undone"), title: say("彻底删除", "Delete permanently"),
          run: async () => {
            props.close();
            await erase(props.id);
          },
        })} />
        <Act strong title={say("恢复", "Restore")} onPress={() => perform(async () => {
          props.close();
          const gone = s();
          if (gone) await recover(gone);
        })} />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 32, paddingTop: 6, paddingBottom: 32, gap: 14 }}>
          <Text style={{ fontSize: 24, lineHeight: 32, fontWeight: 700, color: page().text }}>{s() ? titleOf(s()!) : ""}</Text>
          <If when={s() && tagsOf(s()!).length}><Text style={{ fontSize: 13, color: page().sub }}>{s()?.tags}</Text></If>
          <Text style={{ userSelect: "text", fontSize: 15, lineHeight: 25, color: page().text }}><Pieces of={s() ? piecesOf({ body: s()!.body.slice(0, 20_000), rich: s()!.rich }) : []} /></Text>
        </View>
      </Scroll>
    </View>
  );
}
