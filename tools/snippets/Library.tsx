// 片段库：一个安静的编辑器。左边挑一格，中间挑一条，右边直接写，下面看展开后的样子。改了自动存。
import { accent, Act, AppsSetting, AtlasError, BAR, Desk, fade, files, look, Nothing, page, perform, say, SearchBox, saveSetting, setting, SideHead, SideItem, Symbol, toast, Tune } from "atlas-sdk";
import { cleanup, computed, effect, type InputRef, keymap, List, type PressEvent, resource, Scroll, signal, Storage, Text, untracked, View } from "nsh";
import { Input, Switch, TextView, TitleBar } from "nsh/base";
import { strangers } from "./fill";
import { Habits } from "./Habits";
import { readFile, TYPES } from "./imports";
import { pause, paused, pauseNote } from "./pause";
import type { preview } from "./preview";
import { Start } from "./Start";
import { allTags, alive, appsOf, belongs, bring, byId, type Draft, draftOf, EMPTY, erase, everything, KEPT_DAYS, LONGEST, matching, pin, pinAll, prepare, recover, removeAll, save, settle, type Snippet, sort, tagAll, tagsOf } from "./store";
import { sample, TryBox } from "./TryBox";
import { explain, keywordNote, refusal, strange, VARIABLES } from "./words";

const SHELVES = ["all", "used", "pinned", "keyword"] as const;
const SYMBOLS: Record<string, string> = { all: "text.quote", used: "clock", pinned: "pin", keyword: "keyboard", deleted: "trash" };
const nameOf = (shelf: string) =>
  ({ all: say("全部", "All"), used: say("最近用过", "Recently used"), pinned: say("置顶", "Pinned"), keyword: say("有缩写的", "With a keyword"), deleted: say("最近删除", "Recently deleted") })[shelf] ?? shelf.slice(1);
const titleOf = (s: Snippet) => s.name || say("还没写名字", "Untitled");
/** 名字下面那一行：名字就是第一行时，接着往后写。 */
const glimpse = (s: Snippet) => {
  const flat = s.body.slice(0, 400).replace(/\s+/g, " ").trim();
  return (flat.startsWith(s.name) && flat.slice(s.name.length).trim()) || flat;
};

/** 底下浮着的一句话，带一件能做的事。 */
interface Offer {
  text: string;
  title: string;
  run: () => Promise<unknown>;
}

const from = (s?: Snippet): Draft => (s ? draftOf(s) : EMPTY);
const same = (a: Draft, b: Draft) => (Object.keys(EMPTY) as (keyof Draft)[]).every((key) => a[key] === b[key]);
const blank = (d: Draft) => !d.name && !d.body && !d.keyword && !d.tags;
/** 第一次用的那几步走过了。 */
const MET = "met";
/** 还没存进去的：缩写重了、太长、没存成。切走再回来还在。 */
const unsaved = new Map<string, Draft>();
/** 一条一条存，后写的不会被先写的盖掉。 */
let writing: Promise<unknown> = Promise.resolve();
const write = (id: string, draft: Draft) => {
  const done = writing.then(() => save(draft, id));
  writing = done.catch(() => undefined);
  return done;
};

export function Library(props: { /** 一打开就到设置。 */ habits?: boolean; /** 放进大窗口下面的那个应用。 */ insert: (id: string) => Promise<void>; copy: (draft: Draft) => Promise<void>; exportAll: () => Promise<void> }) {
  watchApps();
  const shelf = signal(props.habits ? "settings" : "all");
  const text = signal("");
  /** 选中的几条；正好一条就在右边打开。 */
  const marked = signal<string[]>([]);
  const picked = () => (marked().length === 1 ? marked()[0]! : null);
  const open = (id: string | null) => marked.set(id ? [id] : []);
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
  const create = () => {
    if (shelf() === "deleted" || shelf() === "settings") shelf.set("all");
    text.set("");
    if (fresh()) started();
    open(crypto.randomUUID());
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
      text: say(`删掉了${what}，${KEPT_DAYS} 天内都能找回`, `Deleted ${what}. Recoverable for ${KEPT_DAYS} days`), title: say("撤销", "Undo"),
      run: async () => { for (const s of gone) await recover(s); },
    });
  };
  const press = (id: string, event: PressEvent) => {
    if (event.modifiers.platform || event.modifiers.control) return marked.update((all) => (all.includes(id) ? all.filter((one) => one !== id) : [...all, id]));
    if (event.modifiers.shift && marked().length) {
      const all = rows().map((s) => s.id);
      const [a, b] = [all.indexOf(marked()[0]!), all.indexOf(id)].sort((x, y) => x - y) as [number, number];
      return marked.set(all.slice(Math.max(a, 0), b + 1));
    }
    if (fresh()) started();
    open(id);
    if (event.clickCount === 2 && !byId(id)?.deleted) void perform(() => props.insert(id));
  };
  /** 窗口开久了，Atlas 不让工具弹选文件的窗口，要告诉用户去哪做。 */
  const withFiles = (command: string, run: () => Promise<unknown>) => perform(async () => {
    try {
      await run();
    } catch (error) {
      if (!(error instanceof AtlasError) || error.code !== "denied") throw error;
      toast(say(`现在打不开选文件的窗口，请在 Atlas 里搜“${command}”`, `Can’t open a file dialog right now. Search for “${command}” in Atlas`), true);
    }
  });
  const load = async () => {
    const file = await files.open(TYPES);
    if (!file) return;
    let all;
    try {
      all = readFile(file);
    } catch {
      return toast(say(`看不懂 ${file.name}`, `Couldn’t read ${file.name}`), true);
    }
    const fresh = sort(all).filter((x) => x.verdict !== "exists").length;
    if (!fresh) return toast(all.length ? say("里面的片段都已经有了", "You already have all of these snippets") : say("这个文件里没有片段", "No snippets in this file"));
    offer.set({
      text: say(`${file.name} 里有 ${fresh} 条新的`, `${fresh} new in ${file.name}`) + (all.length > fresh ? say(`，${all.length - fresh} 条已经有了`, `, ${all.length - fresh} already here`) : ""),
      title: say("导入", "Import"),
      run: async () => {
        const n = await bring(all);
        go("all");
        toast(say(`已导入 ${n} 条`, `Imported ${n} snippets`));
      },
    });
  };
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+f", () => box?.focus(), here);
  keymap.bind("mod+n", create, here);
  keymap.bind("escape", () => (offer() ? offer.set(null) : marked().length > 1 ? open(null) : text.set("")), here);
  const quiet = { when: "notEditing", scope: "window", overFocused: "pointer" } as const;
  keymap.bind("mod+a", () => shelf() === "settings" || marked.set(rows().map((s) => s.id)), quiet);
  keymap.bind("enter", () => {
    const id = picked();
    if (id && shelf() !== "settings" && byId(id) && !byId(id)!.deleted) void perform(() => props.insert(id));
  }, quiet);

  return (
    <Desk
      sideWidth={196}
      side={
        <>
          <View role="tablist" style={{ gap: 2 }}>
            <Each of={SHELVES}>{(one) => <SideItem title={nameOf(one())} symbol={SYMBOLS[one()]} count={count(one())} on={shelf() === one()} onPress={() => go(one())} />}</Each>
          </View>
          <If when={allTags().length}>
            <SideHead>{say("标签", "Tags")}</SideHead>
            <Each of={allTags()} key={(tag) => tag}>{(tag) => <SideItem title={tag()} symbol="number" count={count(`#${tag()}`)} on={shelf() === `#${tag()}`} onPress={() => go(`#${tag()}`)} />}</Each>
          </If>
          <View style={{ height: 14 }} />
          <SideItem title={nameOf("deleted")} symbol={SYMBOLS.deleted} count={count("deleted")} on={shelf() === "deleted"} onPress={() => go("deleted")} />
          <SideItem title={say("打字习惯", "Typing habits")} symbol="slider.horizontal.3" on={shelf() === "settings"} onPress={() => go("settings")} />
          <View style={{ marginTop: 14, paddingHorizontal: 10, gap: 7 }}>
            <Text role="status" style={{ fontSize: 12, lineHeight: 17, color: paused() ? page().text : page().sub }}>{pauseNote()}</Text>
            <View style={{ flexDirection: "row" }}><Act strong={paused()} title={paused() ? say("继续展开", "Resume") : say("暂停展开", "Pause")} onPress={() => perform(() => pause(paused() ? 0 : undefined))} /></View>
          </View>
          <View style={{ marginTop: 14, paddingHorizontal: 8, flexDirection: "row", gap: 6 }}>
            <Act title={say("导入", "Import")} onPress={() => withFiles(say("导入文字片段", "Import snippets"), load)} />
            <Act title={say("导出", "Export")} disabled={!alive().length} onPress={() => withFiles(say("导出文字片段", "Export snippets"), props.exportAll)} />
          </View>
        </>
      }
    >
      <If when={shelf() !== "settings"} else={<Habits />}>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ width: 272, borderRightWidth: 1, borderColor: page().shore }}>
          <TitleBar style={{ height: BAR, paddingLeft: 14, paddingRight: 10, gap: 6, alignItems: "center" }}>
            <View style={{ flex: 1 }}><SearchBox handle={(node) => (box = node)} label={say("搜名字、缩写、内容", "Search snippets")} value={text()} onChange={text.set} /></View>
            <Act bare symbol="square.and.pencil" title={say("新建", "New snippet")} onPress={create} />
            <Tune />
          </TitleBar>
          <If when={rows().length} else={
            <Text style={{ paddingTop: 48, paddingHorizontal: 24, fontSize: 13, lineHeight: 20, textAlign: "center", color: page().sub }}>
              {text().trim() ? say(`没有“${text().trim()}”`, `No results for “${text().trim()}”`) : shelf() === "deleted" ? say(`删掉的会在这里留 ${KEPT_DAYS} 天`, `Deleted snippets stay here for ${KEPT_DAYS} days`) : say("这里还没有片段", "No snippets here")}
            </Text>
          }>
            <List each={rows()} keyExtractor={(s) => s.id} estimatedItemSize={62} role="listbox" style={{ flex: 1 }}>
              {(s) => <Row snippet={s()} on={marked().includes(s().id)} press={(event) => press(s().id, event)} />}
            </List>
          </If>
        </View>
        <View style={{ flex: 1 }}>
          <Each of={picked() ? [picked()!] : []} key={(id) => id}>
            {(id) => (
              <If when={byId(id())?.deleted ?? null} else={<Editor id={id()} copy={props.copy} insert={props.insert} twin={twin} drop={(one) => drop([one])} />}>
                <Gone id={id()} offer={offer.set} close={() => open(null)} />
              </If>
            )}
          </Each>
          <If when={marked().length > 1}><Many ids={marked()} gone={shelf() === "deleted"} drop={drop} offer={offer.set} close={() => open(null)} /></If>
          <If when={!marked().length && fresh()}><Start load={() => withFiles(say("导入文字片段", "Import snippets"), load)} done={started} /></If>
          <If when={!marked().length && !fresh()}>
            <View style={{ flex: 1 }}>
              <TitleBar style={{ height: BAR }} />
              <Nothing
                symbol="text.quote"
                title={alive().length ? say("挑一条来改", "Pick a snippet to edit") : say("把常打的字存在这里", "Keep the text you type often")}
                note={alive().length ? say("改了会自动存好", "Changes are saved as you type") : say("地址、签名、常用的回复。给它起个缩写，在哪打都会展开", "Addresses, signatures, replies. Give one a keyword and it expands anywhere you type")}
              >
                <Act strong title={say("新建片段", "New snippet")} onPress={create} />
              </Nothing>
            </View>
          </If>
        </View>
        <If when={offer()}>
          {(now) => (
            <View style={{ position: "absolute", left: 20, right: 20, bottom: 18, alignItems: "center" }}>
              <View role="status" style={{ maxWidth: "100%", height: 44, paddingLeft: 18, paddingRight: 8, gap: 8, borderRadius: 22, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: "0 8px 28px rgba(0, 0, 0, 0.24)" }}>
                <Text style={{ flexShrink: 1, marginRight: 6, fontSize: 13, numberOfLines: 1, color: page().text }}>{now().text}</Text>
                <Act strong title={now().title} onPress={() => perform(async () => {
                  const { run } = now();
                  offer.set(null);
                  await run();
                })} />
                <Act bare symbol="xmark" title={say("关掉", "Dismiss")} onPress={() => offer.set(null)} />
              </View>
            </View>
          )}
        </If>
      </View>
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
    toast(say(`加上了标签“${tag().trim()}”`, `Added the tag “${tag().trim()}”`));
    tag.set("");
  });
  return (
    <View style={{ flex: 1 }}>
      <TitleBar style={{ height: BAR }} />
      <View style={{ paddingHorizontal: 32, paddingTop: 6, gap: 18 }}>
        <Text role="header" style={{ fontSize: 24, fontWeight: 700, color: page().text }}>{say(`选了 ${props.ids.length} 条`, `${props.ids.length} selected`)}</Text>
        <View style={{ gap: 6 }}>
          <Each of={all().slice(0, 8)} key={(s) => s.id}>{(s) => <Text style={{ fontSize: 13, numberOfLines: 1, color: page().sub }}>{titleOf(s())}</Text>}</Each>
          <If when={all().length > 8}><Text style={{ fontSize: 13, color: page().sub }}>{say(`还有 ${all().length - 8} 条`, `And ${all().length - 8} more`)}</Text></If>
        </View>
        <If when={!props.gone} else={
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Act strong title={say("找回", "Recover")} onPress={() => perform(async () => {
              const list = all();
              props.close();
              for (const s of list) await recover(s);
            })} />
            <Act title={say("彻底删除", "Delete for good")} onPress={() => {
              const ids = props.ids;
              props.offer({ text: say(`彻底删除这 ${ids.length} 条，找不回来`, `Delete these ${ids.length} for good? This can’t be undone`), title: say("彻底删除", "Delete for good"), run: async () => { props.close(); await erase(...ids); } });
            }} />
          </View>
        }>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Input testID="tag-all" autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("给这几条加标签", "Add a tag to these")} placeholder={say("给这几条加标签", "Add a tag to these")} value={tag()} onChange={({ value }) => tag.set(value)} onSubmit={add} style={{ width: 220, height: 30, paddingHorizontal: 12, borderRadius: 15, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }} />
            <Act title={say("加上", "Add")} disabled={!tag().trim()} onPress={add} />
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

function Row(props: { snippet: Snippet; on: boolean; press: (event: PressEvent) => void }) {
  const s = () => props.snippet;
  return (
    <View style={{ height: 62, paddingHorizontal: 8, paddingVertical: 2 }}>
      <View
        role="option"
        accessibilityLabel={titleOf(s())}
        accessibilityState={{ selected: props.on }}
        onPress={props.press}
        hoverStyle={props.on ? undefined : { backgroundColor: page().selected }}
        style={{ flex: 1, paddingHorizontal: 12, gap: 4, borderRadius: 10, justifyContent: "center", backgroundColor: props.on ? fade(accent(), 0.18) : "transparent" }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{titleOf(s())}</Text>
          <If when={s().pinned}><Symbol name="pin.fill" size={9} color={page().sub} /></If>
          <If when={s().keyword}><Text style={{ maxWidth: 96, fontSize: 11, fontFamily: "ui-monospace", numberOfLines: 1, color: page().sub }}>{s().keyword}</Text></If>
        </View>
        <Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{glimpse(s()) || say("还没写内容", "No text yet")}</Text>
      </View>
    </View>
  );
}

const PAUSE = 500;
/**
 * 只在哪些应用里展开。选应用的零件只认清单里的一项设置，所以借一项来用：先放进这条的，等它到了再跟着变。
 * 系统的选择窗口开着时能切到别的片段，所以两项轮着借，选好的记到借它的那一条，不是现在开着的那条。
 * shortcut: 选择窗口开着时连着打开另外两条的这一格，还是会记错；SDK 有了能直接给值的选应用零件，就换掉。
 */
const SLOTS = ["editing", "editing-2"];
const lent = new Map<string, { owner: string; value: string; here: boolean }>();
/** 开着的那条自己收，好和没存的字一起存。 */
const takers = new Map<string, (apps: string) => void>();
let turn = 0;
const listed = (slot: string) => (setting<string[] | undefined>(slot) ?? []).join("\n");
/** 在 `Library` 里跑，片段切走了它还在。 */
function watchApps(): void {
  for (const slot of SLOTS) effect(() => {
    const next = listed(slot);
    untracked(() => {
      const one = lent.get(slot);
      if (!one) return;
      if (!one.here) return void (one.here = next === one.value);
      if (next === one.value) return;
      one.value = next;
      const take = takers.get(one.owner);
      if (take) return take(next);
      const old = byId(one.owner);
      if (old) void perform(() => write(one.owner, { ...from(old), apps: next }));
    });
  });
}
function OnlyIn(props: { id: string; apps: string }) {
  const [owner, wanted] = untracked(() => [props.id, props.apps] as const);
  const slot = SLOTS[turn++ % SLOTS.length]!;
  const here = untracked(() => listed(slot)) === wanted;
  lent.set(slot, { owner, value: wanted, here });
  if (!here) void saveSetting(slot, appsOf({ apps: wanted }));
  return (
    <View style={{ marginTop: 6, gap: 7 }}>
      <AppsSetting id={slot} label={say("只在这些应用里展开", "Expand only in these apps")} />
      <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("空着就在哪都展开。同一个缩写，写了应用的优先", "Leave it empty to expand everywhere. With the same keyword, the one with apps wins")}</Text>
    </View>
  );
}

function Editor(props: { id: string; insert: (id: string) => Promise<void>; copy: (draft: Draft) => Promise<void>; twin: (draft: Draft) => Promise<void>; drop: (id: string) => Promise<void> }) {
  const { id } = props;
  const stored = () => byId(id);
  /** 数据库里应该是什么样，用来认出别的电脑同步来的改动。 */
  let wrote = from(stored());
  const kept = signal(wrote);
  const draft = signal(unsaved.get(id) ?? kept());
  let timer: ReturnType<typeof setTimeout> | undefined;
  let body: InputRef | undefined;
  const flush = async () => {
    clearTimeout(timer);
    const now = draft();
    if (now === kept() || (blank(now) && !stored())) return;
    unsaved.set(id, now);
    if (now.body.length > LONGEST) return;
    const refused = refusal(now.keyword, id, now.apps) !== null;
    const next = settle({ ...now, keyword: refused ? (stored()?.keyword ?? "") : now.keyword });
    if (!stored() || !same(next, from(stored()))) await write(id, next);
    wrote = next;
    kept.set(now);
    if (!refused && unsaved.get(id) === now) unsaved.delete(id);
  };
  const set = (part: Partial<Draft>) => {
    draft.update((now) => ({ ...now, ...part }));
    clearTimeout(timer);
    timer = setTimeout(() => void perform(flush), PAUSE);
  };
  takers.set(id, (apps) => set({ apps }));
  cleanup(() => {
    takers.delete(id);
    void untracked(() => perform(flush));
  });
  effect(() => {
    const now = stored();
    untracked(() => {
      if (!now || draft() !== kept() || same(from(now), wrote)) return;
      wrote = from(now);
      kept.set(wrote);
      draft.set(wrote);
    });
  });
  const uuid = crypto.randomUUID().toUpperCase();
  const seen = computed(() => {
    try {
      return sample(draft(), uuid);
    } catch (error) {
      return { wrong: explain(error) };
    }
  });
  const wrong = () => {
    const { wrong: loop } = seen() as { wrong?: string };
    const odd = strangers(draft().body);
    return loop ?? (odd.length ? strange(odd) : undefined);
  };
  const long = () => draft().body.length > LONGEST;
  const state = () =>
    long() ? say(`${draft().body.length} 个字，最多 ${LONGEST} 个，超了没有存`, `${draft().body.length} characters. The limit is ${LONGEST}, so this isn’t saved`)
      : draft() !== kept() ? say("正在写", "Editing")
      : refusal(draft().keyword, id, draft().apps) ? say("除了缩写，都存好了", "Saved, except the keyword")
      : stored() ? say(`${draft().body.length} 个字，已存好`, `${draft().body.length} characters, saved`) : "";
  const after = (run: () => Promise<unknown>) => perform(async () => {
    await flush();
    await run();
  });
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+s", () => void perform(flush), here);
  keymap.bind("mod+d", () => blank(draft()) || void after(() => props.twin(draft())), here);
  keymap.bind("mod+shift+c", () => !draft().body || void perform(() => props.copy(draft())), here);
  const insertIt = () => void after(() => props.insert(id));
  keymap.bind("mod+enter", () => blank(draft()) || insertIt(), here);
  /** 只有点了才展开，平时写一句就够。 */
  const choosing = signal(false);
  const small = () => ({ flex: 1, height: 26, fontSize: 13, color: page().text, placeholderColor: page().sub }) as const;

  return (
    <View style={{ flex: 1 }}>
      <TitleBar style={{ height: BAR, paddingLeft: 32, paddingRight: 14, gap: 4, alignItems: "center" }}>
        <Text role="status" style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{state()}</Text>
        <Act strong title={say("插入", "Insert")} symbol="arrow.turn.down.left" disabled={!draft().body || long()} onPress={insertIt} />
        <Act bare title={say("复制", "Copy")} symbol="doc.on.doc" disabled={!draft().body} onPress={() => perform(() => props.copy(draft()))} />
        <Act bare title={say("再建一个一样的", "Duplicate")} symbol="plus.square.on.square" disabled={blank(draft())} onPress={() => after(() => props.twin(draft()))} />
        <Act bare title={stored()?.pinned ? say("取消置顶", "Unpin") : say("置顶", "Pin")} symbol={stored()?.pinned ? "pin.fill" : "pin"} on={stored()?.pinned === 1} disabled={!stored()} onPress={() => after(() => pin(id, !stored()?.pinned))} />
        <Act bare title={say("删除", "Delete")} symbol="trash" onPress={() => after(() => props.drop(id))} />
      </TitleBar>
      <View style={{ paddingHorizontal: 32, paddingTop: 6 }}>
        <Input
          testID="name"
          autoCorrect={false}
          accessibilityLabel={say("名字", "Name")}
          placeholder={settle({ ...draft(), name: "" }).name || say("名字", "Name")}
          value={draft().name}
          onChange={({ value }) => set({ name: value })}
          style={{ height: 36, fontSize: 24, fontWeight: 700, color: page().text, placeholderColor: page().sub }}
        />
        <View style={{ marginTop: 6, flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text style={{ fontSize: 13, color: page().sub }}>{say("缩写", "Keyword")}</Text>
          <Input testID="keyword" autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("缩写", "Keyword")} placeholder={say("例如 ;dz", "Such as ;addr")} value={draft().keyword} onChange={({ value }) => set({ keyword: value })} style={{ ...small(), fontFamily: "ui-monospace" }} />
          <Text style={{ fontSize: 13, color: page().sub }}>{say("标签", "Tags")}</Text>
          <Input testID="tags" autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("标签", "Tags")} placeholder={say("用逗号分开", "Separate with commas")} value={draft().tags} onChange={({ value }) => set({ tags: value })} style={small()} />
          <Text style={{ fontSize: 13, color: page().sub }}>{say("带格式", "Formatted")}</Text>
          <Switch
            checked={draft().rich}
            onChange={({ checked }) => set({ rich: checked })}
            accessibilityLabel={say("带格式，用 Markdown 写", "Formatted, written in Markdown")}
            trackClass="w-8 h-5 p-0.5 rounded-full"
            trackStyle={{ backgroundColor: draft().rich ? accent() : look().dark ? "#77777D" : "#8E8E93" }}
            thumbClass="size-4 rounded-full bg-white checked:translate-x-3"
          />
        </View>
        <If when={draft().keyword}>
          <Text testID="keyword-note" style={{ marginTop: 2, fontSize: 12, lineHeight: 17, color: refusal(draft().keyword, id, draft().apps) ? page().text : page().sub }}>
            {refusal(draft().keyword, id, draft().apps) ? say(`${keywordNote(draft().keyword, id, draft().apps)}，缩写没有存`, `${keywordNote(draft().keyword, id, draft().apps)}, so it isn’t saved`) : keywordNote(draft().keyword, id, draft().apps)}
          </Text>
          <View style={{ marginTop: 8, flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <Act
              title={appsOf(draft()).length ? say(`只在 ${appsOf(draft()).length} 个应用里展开`, `Only in ${appsOf(draft()).length} apps`) : say("在哪都展开", "Expands everywhere")}
              symbol="app.badge" on={choosing()} onPress={() => choosing.update((on) => !on)}
            />
            <If when={/[a-z]/i.test(draft().keyword)}>
              <Act title={say("跟着打的大小写变", "Match the case I type")} symbol="textformat" on={draft().cased} onPress={() => set({ cased: !draft().cased })} />
            </If>
          </View>
          <If when={choosing()}><OnlyIn id={id} apps={draft().apps} /></If>
        </If>
      </View>
      <View style={{ height: 1, marginTop: 12, marginHorizontal: 32, backgroundColor: page().shore }} />
      <Input
        testID="body"
        ref={(node) => (body = node)}
        multiline
        autoCorrect={false}
        autoCapitalize="none"
        accessibilityLabel={say("内容", "Text")}
        placeholder={say("写点什么。下面的变量点一下就插进来", "Write something. Click a placeholder below to insert it")}
        value={draft().body}
        onChange={({ value }) => set({ body: value })}
        style={{ flex: 3, minHeight: 0, paddingHorizontal: 32, paddingVertical: 14, fontSize: 15, lineHeight: 25, color: page().text, placeholderColor: page().sub }}
      />
      <View style={{ paddingHorizontal: 32, paddingVertical: 10, flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Each of={VARIABLES} key={([code]) => code}>
          {(v) => <Act title={say(v()[1], v()[2])} onPress={() => {
            body?.insertText(v()[0]);
            body?.focus();
          }} />}
        </Each>
      </View>
      <View style={{ flex: 2, minHeight: 150, borderTopWidth: 1, borderColor: page().shore, backgroundColor: page().water }}>
        <Text role="header" style={{ paddingTop: 12, paddingHorizontal: 32, fontSize: 12, fontWeight: 600, color: page().sub }}>{say("展开以后", "When it expands")}</Text>
        <Scroll style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 32, paddingTop: 8, paddingBottom: 18, gap: 10 }}>
            <Seen of={seen()} />
            <If when={wrong()}>{(why) => <Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{why()}</Text>}</If>
          </View>
        </Scroll>
        <If when={draft().keyword.trim() && draft().body && !refusal(draft().keyword, id, draft().apps)}>
          <View style={{ paddingHorizontal: 32, paddingTop: 4, paddingBottom: 14 }}>
            <TryBox label={say(`在这里打 ${draft().keyword.trim()} 试试`, `Type ${draft().keyword.trim()} here to try it`)} all={() => [{ keyword: draft().keyword.trim(), draft: draft() }]} />
          </View>
        </If>
      </View>
    </View>
  );
}

function Seen(props: { of: ReturnType<typeof preview> | { wrong: string } }) {
  const html = () => ("html" in props.of ? props.of.html : undefined);
  const pieces = () => ("pieces" in props.of ? props.of.pieces : []);
  return (
    <If when={html()} else={
      <Text testID="seen" style={{ userSelect: "text", fontSize: 14, lineHeight: 23, color: page().text }}>
        <Each of={pieces()} key="index">
          {(piece) => (
            <Text style={{ color: piece().kind === "cursor" ? accent() : page().text, backgroundColor: piece().kind === "value" ? fade(accent(), 0.18) : "transparent" }}>{piece().kind === "cursor" ? "▏" : piece().text}</Text>
          )}
        </Each>
      </Text>
    }>
      {(source) => <TextView html={source()} selectable styles={{ root: { fontSize: 14, lineHeight: 23, color: page().text }, link: { color: accent() } }} />}
    </If>
  );
}

/** 最近删除里的一条，只能看、找回或者彻底删掉。 */
function Gone(props: { id: string; offer: (offer: Offer) => void; close: () => void }) {
  const s = () => byId(props.id);
  return (
    <View style={{ flex: 1 }}>
      <TitleBar style={{ height: BAR, paddingLeft: 32, paddingRight: 14, gap: 8, alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{say("已经删除", "Deleted")}</Text>
        <Act title={say("彻底删除", "Delete for good")} onPress={() => props.offer({
          text: say("彻底删除以后找不回来", "This can’t be undone"), title: say("彻底删除", "Delete for good"),
          run: async () => {
            props.close();
            await erase(props.id);
          },
        })} />
        <Act strong title={say("找回", "Recover")} onPress={() => perform(async () => {
          props.close();
          const gone = s();
          if (gone) await recover(gone);
        })} />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 32, paddingTop: 6, paddingBottom: 32, gap: 14 }}>
          <Text style={{ fontSize: 24, lineHeight: 32, fontWeight: 700, color: page().text }}>{s() ? titleOf(s()!) : ""}</Text>
          <If when={s() && tagsOf(s()!).length}><Text style={{ fontSize: 13, color: page().sub }}>{s()?.tags}</Text></If>
          <Text style={{ userSelect: "text", fontSize: 15, lineHeight: 25, color: page().text }}>{s()?.body.slice(0, 20_000)}</Text>
        </View>
      </Scroll>
    </View>
  );
}
