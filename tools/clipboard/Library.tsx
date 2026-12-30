// 剪贴板库：像翻相册一样翻复制过的东西。左边挑类型、分组和来源，中间按天排的卡片，右边看全文、改名、动手。
import { accent, Act, clipboard, Desk, DeskBar, fade, inkOn, Nothing, openCommand, page, perform, say, SearchBox, Sheet, SideHead, SideItem, Symbol, toast } from "atlas-sdk";
import { type ContextMenuEvent, cleanup, computed, effect, Image, type InputRef, keymap, linkedSignal, type JSX, List, type ListRef, type PressEvent, resource, Scroll, signal, Storage, Text, untracked, View } from "nsh";
import { Input, Tooltip } from "nsh/base";
import { Menu, type MenuItem } from "nsh/desktop";
import { KeyBox } from "../shared/KeyBox";
import { type Deed, deedsFor, openIt, paste, reveal, toAi, toSnippet, undoDeed } from "./actions";
import { addGroup, ago, bytes, dayOf, type Filter, find, fullText, type Group, groups, type Item, KINDS, movePin, narrowed, newerThan, PAGE, pin, putIn, removeGroup, rename, renameGroup, type Scope, stays, type Totals, totals, undoable, version, WHENS } from "./history";
import { dropKey, keyOf, renameKey, setKey } from "./keys";
import { hasText, KIND_NAMES, seen, thumbnail, titleOf, WHEN_NAMES } from "./look";
import { Rules, Shapes } from "./Rules";
import { flip, isOpen, isSecret, shown } from "./secret";

const SYMBOLS: Record<Filter, string> = { all: "tray.full", pinned: "pin", text: "text.alignleft", link: "link", color: "paintpalette", image: "photo", file: "doc" };
/** `low` 是一行里全是短的时候。 */
const CARD = { least: 168, height: 148, low: 92, foot: 30, gap: 12 };
const SHELVES = ["all", "pinned"] as const;
const EDGE = 22;
const SIDE = 300;
/** 第一次用的那一条看过了。 */
const MET = "met";
const ARROWS = ["up", "down", "left", "right"] as const;

/** 一眼就看完的：颜色、链接、文件、一句话。 */
const brief = (item: Item) => (item.kind === "text" ? !item.name && item.text.length <= 40 && !item.text.trim().includes("\n") : item.kind !== "image");
/** 要占两格的：横着的图，和读得久的字。 */
const large = (item: Item) => (item.kind === "image" ? (item.width ?? 0) > (item.height ?? 0) * 1.25 : item.kind === "text" && (item.text.length + (item.text.match(/[\u2e80-\uffff]/g)?.length ?? 0) > 150 || // 汉字占两个字母宽
    item.text.trim().split("\n").length > 5));
interface Line { id: string; cards: { item: Item; span: number }[]; low: boolean }

/** 应用的图标，读过的不再读。 */
const icons = signal<Record<string, string>>({});
const tried = new Set<string>();
function wantIcons(apps: string[]): void {
  const fresh = apps.filter((app) => app && !tried.has(app));
  if (!fresh.length) return;
  fresh.forEach((app) => tried.add(app));
  void clipboard.icons(fresh).then((found) => icons.update((all) => ({ ...all, ...found })), (error: unknown) => console.warn(String(error)));
}
function AppIcon(props: { app: string; size: number }) {
  return (
    <If when={icons()[props.app]} else={<View style={{ width: props.size, alignItems: "center" }}><Symbol name="app.dashed" size={props.size * 0.8} /></View>}>
      {(src) => <Image src={src()} style={{ width: props.size, height: props.size, pointerEvents: "none" }} />}
    </If>
  );
}

/** 右键菜单和“更多”：按用、整理、删除分成几段。 */
const menuOf = (deeds: Deed[]): MenuItem[] => deeds.flatMap((deed, i) => [
  ...(i && deed.part !== deeds[i - 1]!.part ? [{ type: "separator" } as const] : []),
  { label: deed.title, shortcut: i ? deed.shortcut : "enter", onSelect: () => void perform(deed.run) },
]);

export function Library(props: { /** 一打开就到设置。 */ rules?: boolean; /** 系统不让读剪贴板。 */ blocked?: boolean }) {
  const scope = signal<Scope>({ kind: "all" });
  const rules = signal(props.rules === true);
  const text = signal("");
  const width = signal(800);
  const picked = signal<string[]>([]);
  /** 正在改哪一条要粘贴的内容。 */
  const editing = signal<string | null>(null);
  /** 正在给分组起名字；`group` 没写是新建，建好把 `ids` 放进去。 */
  const naming = signal<{ group?: Group; ids: string[] } | null>(null);
  /** 第一次用；读到以前先当用过，免得闪一下。 */
  const fresh = signal(false);
  void Storage.getItem(MET).then((met) => fresh.set(met === null));
  const greeted = () => {
    fresh.set(false);
    void Storage.setItem(MET, "yes");
  };
  let box: InputRef | undefined;
  let nameBox: InputRef | undefined;
  let list: ListRef | undefined;
  /** 换了找什么，又从第一批开始。 */
  const limit = linkedSignal(() => (void [text(), scope()], PAGE));
  const found = resource(() => ({ text: text(), scope: scope(), limit: limit(), version: version() }), (q) => find(q.text, q.scope, true, q.limit));
  const items = () => found()?.items ?? [];
  const more = () => {
    if ((found()?.total ?? 0) > items().length && limit() <= items().length) limit.update((n) => n + PAGE);
  };
  const sums = resource(() => ({ version: version() }), totals);
  const shelves = resource(() => ({ version: version() }), groups);
  /** 照点的先后，粘贴也是这个先后。 */
  const chosen = computed(() => picked().flatMap((id) => items().find((item) => item.id === id) ?? []));
  effect(() => wantIcons([...new Set([...(sums()?.sources ?? []), ...items().slice(0, PAGE)].map((one) => one.source))]));
  const columns = () => Math.max(1, Math.floor((width() - EDGE * 2 + CARD.gap) / (CARD.least + CARD.gap)));
  const byHand = () => scope().kind === "pinned";
  /** 每天一个标题，下面一行行卡片。置顶的照用户排的顺序，不分天。 */
  const rows = computed(() => {
    const out: ({ id: string; day: string } | Line)[] = [];
    let day = "";
    let left = 0;
    for (const item of items()) {
      const at = byHand() ? "" : dayOf(item.at);
      if (at !== day) {
        out.push({ id: `day ${(day = at)}`, day: at });
        left = 0;
      }
      const span = Math.min(large(item) ? 2 : 1, columns());
      const last = out.at(-1);
      if (last && "cards" in last && span <= left) {
        last.cards.push({ item, span });
        last.low &&= brief(item);
      } else {
        out.push({ id: item.id, cards: [{ item, span }], low: brief(item) });
        left = columns();
      }
      left -= span;
    }
    return out;
  });
  const cell = () => (width() - EDGE * 2 - CARD.gap * (columns() - 1)) / columns();
  /** ⇧ 点从哪一条算起。 */
  let anchor = "";
  const press = (item: Item, event: PressEvent) => {
    if (event.modifiers.shift && picked().length) {
      const all = items();
      const [a, b] = [all.findIndex((one) => one.id === anchor), all.findIndex((one) => one.id === item.id)].sort((x, y) => x - y) as [number, number];
      return picked.set(oldFirst(all.slice(Math.max(a, 0), b + 1)));
    }
    anchor = item.id;
    if (event.modifiers.platform || event.modifiers.control) return picked.update((all) => (all.includes(item.id) ? all.filter((id) => id !== item.id) : [...all, item.id]));
    if (event.clickCount === 2) return void perform(() => paste({ id: item.id }, item));
    picked.set([item.id]);
  };
  /** 方向键按卡片的位置走；还没选过就从第一张开始。 */
  const step = (key: (typeof ARROWS)[number]) => {
    const lines = rows().flatMap((row, at) => ("cards" in row ? [{ at, cards: row.cards.map((one) => one.item), spans: row.cards.map((one) => one.span) }] : []));
    /** 第几格的中间。 */
    const middle = (spans: number[], n: number) => spans.slice(0, n).reduce((sum, one) => sum + one, 0) + spans[n]! / 2;
    const y = lines.findIndex(({ cards }) => cards.some((one) => one.id === picked().at(-1)));
    const x = lines[y]?.cards.findIndex((one) => one.id === picked().at(-1)) ?? 0;
    const to = y < 0 ? 0 : key === "up" || (key === "left" && x === 0) ? y - 1 : key === "down" || (key === "right" && x === lines[y]!.cards.length - 1) ? y + 1 : y;
    const line = lines[to];
    if (!line) return;
    const next = y < 0 ? 0 : to === y ? x + (key === "right" ? 1 : -1) : key === "left" ? line.cards.length - 1 : key === "right" ? 0 : line.spans.reduce((best, _, n) => (Math.abs(middle(line.spans, n) - middle(lines[y]!.spans, x)) < Math.abs(middle(line.spans, best) - middle(lines[y]!.spans, x)) ? n : best), 0);
    picked.set([line.cards[next]!.id]);
    list?.scrollToIndex({ index: line.at, viewPosition: 0.5, animated: false });
  };
  const go = (next: Scope) => {
    rules.set(false);
    scope.set({ ...next, when: scope().when });
    picked.set([]);
  };
  const groupMenu = (all: Item[]): MenuItem[] => {
    const ids = all.map((one) => one.id);
    return [
      ...(shelves() ?? []).map((group) => ({ label: group.name, checked: all.every((one) => one.group === group.id), onSelect: () => void perform(() => putIn(ids, group.id)) })),
      ...(shelves()?.length ? [{ type: "separator" } as const] : []),
      { label: say("新建分组", "New group"), onSelect: () => naming.set({ ids }) },
      ...(all.some((one) => one.group) ? [{ label: say("从分组里拿出来", "Take out of its group"), onSelect: () => void perform(() => putIn(ids, "")) }] : []),
    ];
  };
  const ways = {
    rename: (item: Item) => {
      picked.set([item.id]);
      setTimeout(() => nameBox?.focus());
    },
    edit: (item: Item) => {
      picked.set([item.id]);
      editing.set(item.id);
    },
    group: (all: Item[]) => void Menu.popup(groupMenu(all)),
  };
  /** 大窗口里用 Mac 上习惯的键，小窗里那几个在打字，用不了。 */
  const HERE: Record<string, string> = { "mod+enter": "mod+c", "ctrl+x": "backspace" };
  const deeds = (all: Item[]): Deed[] => {
    const [first] = all;
    if (!first) return [];
    const main = deedsFor(first, all, ways).map((deed) => ({ ...deed, shortcut: HERE[deed.shortcut ?? ""] ?? deed.shortcut }));
    if (all.length > 1) return main;
    return [
      ...main.slice(0, -1), ...(hasText(first) ? [toAi(first), toSnippet(first)] : []),
      ...(text() || narrowed(scope()).length ? [{ title: say("看它前后还复制了什么", "See what was copied around it"), part: "keep" as const, run: () => around(first) }] : []),
      main.at(-1)!,
    ];
  };
  /** 去掉筛选，回到它原来的位置。 */
  const seek = signal<string | null>(null);
  const around = async (item: Item) => {
    const newer = await newerThan(item.at);
    text.set("");
    scope.set({ kind: "all" });
    limit.set((Math.floor(newer / PAGE) + 1) * PAGE);
    seek.set(item.id);
  };
  effect(() => {
    const id = seek();
    const at = id === null ? -1 : rows().findIndex((row) => "cards" in row && row.cards.some((one) => one.item.id === id));
    if (id === null || at < 0 || found()?.items.length !== items().length || narrowed(scope()).length) return;
    seek.set(null);
    picked.set([id]);
    const later = setTimeout(() => list?.scrollToIndex({ index: at, viewPosition: 0.4, animated: false }), 60);
    cleanup(() => clearTimeout(later));
  });
  /** 空格看大图。 */
  const big = signal(false);
  const looking = () => (big() ? chosen().at(-1) : undefined);
  const saveName = async (name: string) => {
    const now = naming();
    if (!now) return;
    naming.set(null);
    if (!name.trim()) return;
    if (now.group) return renameGroup(now.group, name);
    const id = await addGroup(name, now.ids);
    if (!now.ids.length) go({ kind: "all", group: id });
    else toast(say(`放进“${name.trim()}”了`, `Added to “${name.trim()}”`));
  };
  const dissolve = async (group: Group) => {
    go({ kind: "all" });
    await removeGroup(group.id);
    toast(say(`去掉了分组“${group.name}”，里面的都还在`, `Removed the group “${group.name}”. Its items are still here`));
  };

  const here = { when: "always", scope: "window" } as const;
  /** 正在打字时，这些键归输入框。 */
  const quiet = { when: "notEditing", scope: "window" } as const;
  keymap.bind("mod+f", () => box?.focus(), here);
  keymap.bind("escape", () => (big() ? big.set(false) : naming() ? naming.set(null) : editing() ? editing.set(null) : picked().length ? picked.set([]) : text.set("")), here);
  keymap.bind("mod+a", () => rules() || picked.set(oldFirst(items())), quiet);
  keymap.bind("space", () => rules() || !chosen().length || big.update((on) => !on), { ...quiet, overFocused: "pointer" });
  effect(() => {
    if (undoable()) keymap.bind("mod+z", () => void perform(undoDeed().run), quiet);
  });
  for (const key of ARROWS) keymap.bind(key, () => rules() || step(key), { ...quiet, repeat: true });
  // 选了什么，回车和各个快捷键就对它做；设置那一页里不算
  effect(() => {
    if (rules()) return;
    deeds(chosen()).forEach(({ shortcut, run }, i) => {
      const key = i ? shortcut : "enter";
      if (key) keymap.bind(key, () => void perform(run), { ...quiet, overFocused: "pointer" });
    });
  });
  const filter = (next: Partial<Scope>) => {
    scope.update((now) => ({ ...now, ...next }));
    picked.set([]);
  };
  const shelf = () => shelves()?.find((one) => one.id === scope().group);
  const title = () => shelf()?.name ?? KIND_NAMES[byHand() ? "pinned" : "all"]();
  /** 右栏打开、窗口又小时，顶上那排放不下：标题截短，日期只留图标。 */
  const tight = () => width() < 640;
  const heading = () => {
    const [name, most] = [[...title()], tight() ? 8 : 11];
    return name.length > most ? `${name.slice(0, most).join("")}…` : title();
  };
  const Naming = () => <GroupName value={naming()?.group?.name ?? ""} done={(name) => void perform(() => saveName(name))} />;

  return (
    <Desk
      sideWidth={190}
      foot={<SideItem title={say("设置", "Settings")} symbol="slider.horizontal.3" on={rules()} onPress={() => rules.set(true)} />}
      side={
        <>
          <View role="tablist" style={{ gap: 2 }}>
            <Each of={SHELVES}>
              {(kind) => (
                // 拖到“置顶”上就置顶
                <View onDrop={kind() === "pinned" ? ({ value }) => void perform(async () => { for (const id of value as string[]) await pin(id, true); }) : undefined} class="rounded-lg data-drag-over:opacity-60">
                  <SideItem title={KIND_NAMES[kind()]()} symbol={SYMBOLS[kind()]} count={sums()?.kinds[kind()] ?? 0} on={!rules() && scope().group === undefined && byHand() === (kind() === "pinned")} onPress={() => go({ kind: kind() })} />
                </View>
              )}
            </Each>
          </View>
          <SideHead action={<Act bare symbol="plus" title={say("新建分组", "New group")} onPress={() => naming.set({ ids: [] })} />}>{say("分组", "Groups")}</SideHead>
          <Each of={shelves() ?? []} key={(one) => one.id}>
            {(one) => (
              <If when={naming()?.group?.id !== one().id} else={<Naming />}>
                {/* 卡片能拖到分组上 */}
                <View onDrop={({ value }) => void perform(() => putIn(value as string[], one().id))} class="rounded-lg data-drag-over:opacity-60">
                  <SideItem title={one().name} symbol="folder" count={one().n} on={!rules() && scope().group === one().id} onPress={() => go({ kind: "all", group: one().id })} />
                </View>
              </If>
            )}
          </Each>
          <If when={naming() && !naming()!.group}><Naming /></If>
        </>
      }
    >
      <If when={!rules()} else={<Rules sums={sums()} />}>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ flex: 1 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
          <DeskBar title={heading()} note={sums() && found() ? text() || narrowed(scope()).length ? say(`${found()!.total} 条`, `${found()!.total} items`) : say(`${found()!.total} 条，一共占 ${bytes(sums()!.size)}`, `${found()!.total} items, ${bytes(sums()!.size)} in total`) : ""}>
            <If when={tight() && chosen().length ? undefined : shelf()}>
              {(group) => (
                <>
                  <Act bare symbol="pencil" title={say("给分组改名", "Rename group")} onPress={() => naming.set({ group: group(), ids: [] })} />
                  <Act bare symbol="folder.badge.minus" title={say("去掉这个分组，条目留下", "Remove this group and keep its items")} onPress={() => perform(() => dissolve(group()))} />
                </>
              )}
            </If>
            <Act
              symbol="calendar"
              bare={tight()}
              title={scope().when ? WHEN_NAMES[scope().when!]() : say("不限时间", "Any time")}
              on={scope().when !== undefined}
              onPress={() => Menu.popup([
                { label: say("不限时间", "Any time"), checked: !scope().when, onSelect: () => scope.update((now) => ({ ...now, when: undefined })) },
                ...WHENS.map((when) => ({ label: WHEN_NAMES[when](), checked: scope().when === when, onSelect: () => scope.update((now) => ({ ...now, when })) })),
              ])}
            />
            <SearchBox handle={(node) => (box = node)} label={say("搜内容、图里的字、拼音", "Search text, words in images")} width={tight() ? 130 : 200} value={text()} onChange={text.set} />
          </DeskBar>
          <If when={sums()?.kinds.all}><Filters scope={scope()} set={filter} sums={sums()!} apps={width() > 560} counts={width() > 700} /></If>
          <If when={fresh() && sums()?.kinds.all}><Welcome done={greeted} /></If>
          <If when={rows().length} else={
            <If when={found() !== undefined}>
              <Nothing
                symbol={props.blocked && !sums()?.kinds.all ? "hand.raised" : text() ? "magnifyingglass" : shelf() ? "folder" : SYMBOLS[scope().kind]}
                title={props.blocked && !sums()?.kinds.all ? say("系统不让读剪贴板，所以什么都没记", "macOS isn’t letting Atlas read the clipboard, so nothing is recorded") : text() ? say(`没有“${text()}”`, `No results for “${text()}”`) : sums()?.kinds.all ? say("这里还没有东西", "Nothing here yet") : say("去别的应用里复制一句话", "Copy a sentence in another app")}
                note={props.blocked && !sums()?.kinds.all ? say("到系统设置的“隐私与安全性 › 粘贴”里，把 Atlas 改成允许", "In System Settings › Privacy & Security › Paste, set Atlas to Allow") : text() ? undefined : shelf() ? say("把卡片拖到左边的分组上，或者选中后按 ⌘G", "Drag cards onto the group on the left, or select some and press ⌘G") : scope().when ? say("换个时间再看看", "Try another date") : say("再回到这里，就能看见它出现", "Come back here and watch it show up")}
              />
            </If>
          }>
            <List ref={list} each={rows()} keyExtractor={(row) => row.id} estimatedItemSize={CARD.height + CARD.gap} onLoadMore={more} role="listbox" style={{ flex: 1 }}>
              {(row) => {
                const one = row();
                return "day" in one
                  ? <Text role="header" style={{ height: 34, paddingTop: 8, paddingHorizontal: EDGE, fontSize: 13, fontWeight: 600, color: page().text }}>{one.day}</Text>
                  : (
                    <View style={{ height: (row() as Line).low ? CARD.low + CARD.gap : CARD.height + CARD.gap, paddingHorizontal: EDGE, gap: CARD.gap, flexDirection: "row" }}>
                      <Each of={(row() as Line).cards} key={(one) => one.item.id}>
                        {(one) => {
                          const item = () => one().item;
                          return <Card
                            item={item()}
                            width={cell() * one().span + CARD.gap * (one().span - 1)}
                            height={(row() as Line).low ? CARD.low : CARD.height}
                            on={picked().includes(item().id)}
                            nth={picked().length > 1 ? picked().indexOf(item().id) + 1 : 0}
                            press={(event) => press(item(), event)}
                            menu={(event) => {
                              if (!picked().includes(item().id)) picked.set([item().id]);
                              void Menu.popup(menuOf(deeds(chosen())), event.pagePosition);
                            }}
                            carried={picked().includes(item().id) ? picked() : [item().id]}
                            drop={byHand() ? (id) => void perform(() => movePin(id, item().id)) : undefined}
                          />;
                        }}
                      </Each>
                    </View>
                  );
              }}
            </List>
          </If>
          <If when={chosen().length > 1}>
            <Pill text={say(`选了 ${chosen().length} 条`, `${chosen().length} selected`)}>
                <Each of={[[say("合并粘贴", "Paste together"), 0], [say("一条条粘贴", "Paste one by one"), 1], [say("合并复制", "Copy together"), 2]] as [string, number][]} key="index">
                  {(one, i) => <Act title={one()[0]} strong={i() === 0} onPress={() => perform(deeds(chosen())[one()[1]]!.run)} />}
                </Each>
                <Act bare title={say("放进分组", "Add to a group")} symbol="folder.badge.plus" onPress={() => ways.group(chosen())} />
                <Act bare title={say("删除", "Delete")} symbol="trash" onPress={() => perform(deeds(chosen()).at(-1)!.run)} />
            </Pill>
          </If>
          <If when={undoable() && chosen().length < 2}>
            <Pill text={say(`删了 ${undoable()} 条`, `Deleted ${undoable()}`)}><Act strong title={say("撤销", "Undo")} onPress={() => perform(undoDeed().run)} /></Pill>
          </If>
          <If when={looking()}>
            {(item) => (
              <View role="button" accessibilityLabel={say("关掉大图", "Close the preview")} onPress={() => big.set(false)} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, padding: 22, justifyContent: "center", backgroundColor: fade(page().panel, 0.9) }}>
                <Each of={[item()]} key={(one) => one.id}>{(one) => <Large item={one()} />}</Each>
              </View>
            )}
          </If>
        </View>
        <If when={chosen().length === 1}>
          <Each of={[chosen()[0]!]} key={(item) => item.id}>
            {(item) => (
              <Inspector
                item={item()}
                group={shelves()?.find((one) => one.id === item().group)?.name}
                editing={editing() === item().id}
                close={() => editing.set(null)}
                handle={(node) => (nameBox = node)}
                deeds={() => deeds([item()])}
              />
            )}
          </Each>
        </If>
      </View>
      </If>
    </Desk>
  );
}

/** 从旧到新。全选、连着选的时候照这个粘贴。 */
const oldFirst = (all: Item[]) => [...all].sort((a, b) => a.at - b.at).map((one) => one.id);

/** 底下浮着的一条。 */
const Pill = (props: { text: string; children?: JSX.Element }) => (
  <View style={{ position: "absolute", left: 0, right: 0, bottom: 18, alignItems: "center" }}>
    <View role="status" style={{ paddingLeft: 18, paddingRight: 8, height: 44, gap: 8, borderRadius: 22, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: "0 8px 28px rgba(0, 0, 0, 0.24)" }}>
      <Text style={{ marginRight: 4, fontSize: 13, fontWeight: 600, color: page().text }}>{props.text}</Text>
      {props.children}
    </View>
  </View>
);

/** 内容上面的一排：只看哪一类，从哪个应用来的。几样能一起选，再点一下就不筛。 */
function Filters(props: { scope: Scope; set: (next: Partial<Scope>) => void; sums: Totals; /** 放得下应用图标。 */ apps: boolean; /** 放得下数字。 */ counts: boolean }) {
  const chip = (on: boolean) => ({ height: 26, borderRadius: 13, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, backgroundColor: on ? accent() : page().selected }) as const;
  const everything = () => !narrowed(props.scope).length;
  const from = () => props.sums.sources.find((one) => one.source === props.scope.source);
  return (
    <View role="group" accessibilityLabel={say("只看哪些", "Filter")} style={{ paddingHorizontal: EDGE, paddingBottom: 8, gap: 6, flexDirection: "row", alignItems: "center" }}>
      <If when={props.scope.kind !== "pinned"}>
        <Each of={KINDS.filter((kind) => props.sums.kinds[kind] || props.scope.kind === kind)}>
          {(kind) => {
            const on = () => props.scope.kind === kind();
            const ink = () => (on() ? inkOn(accent()) : page().text);
            return (
              <View role="button" accessibilityLabel={KIND_NAMES[kind()]()} accessibilityState={{ pressed: on() }} onPress={() => props.set({ kind: on() ? "all" : kind() })} hoverStyle={{ opacity: 0.8 }} style={{ ...chip(on()), paddingHorizontal: 11 }}>
                <Text style={{ fontSize: 12, color: ink() }}>{KIND_NAMES[kind()]()}</Text>
                {/* 数字是全部里的，筛着别的时就不对了 */}
                <If when={props.counts && everything()}><Text style={{ fontSize: 11, color: page().sub }}>{String(props.sums.kinds[kind()] ?? 0)}</Text></If>
              </View>
            );
          }}
        </Each>
      </If>
      <View style={{ flex: 1 }} />
      <If when={props.apps} else={
        <Act title={from()?.name ?? say("来源", "Copied from")} symbol="square.grid.2x2" on={props.scope.source !== undefined} onPress={() => Menu.popup([
          { label: say("所有应用", "All apps"), checked: props.scope.source === undefined, onSelect: () => props.set({ source: undefined }) },
          ...props.sums.sources.map((one) => ({ label: one.name || say("不知道", "Unknown"), checked: props.scope.source === one.source, onSelect: () => props.set({ source: one.source }) })),
        ])} />
      }>
        <Each of={props.sums.sources} key={(one) => one.source}>
          {(one) => {
            const on = () => props.scope.source === one().source;
            const name = () => one().name || say("不知道", "Unknown");
            return (
              <View role="button" tooltip={<Hint>{say(`从${name()}复制的，${one().n} 条`, `${one().n} from ${name()}`)}</Hint>} accessibilityLabel={say(`从${name()}复制的`, `From ${name()}`)} accessibilityState={{ pressed: on() }} onPress={() => props.set({ source: on() ? undefined : one().source })} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 28, minWidth: 28, paddingHorizontal: on() ? 8 : 0, gap: 6, borderRadius: 9, flexDirection: "row", alignItems: "center", justifyContent: "center", opacity: props.scope.source === undefined || on() ? 1 : 0.45, backgroundColor: on() ? page().selected : "transparent" }}>
                <AppIcon app={one().source} size={20} />
                <If when={on()}><Text style={{ fontSize: 12, color: page().text }}>{name()}</Text><Symbol name="xmark" size={9} /></If>
              </View>
            );
          }}
        </Each>
      </If>
    </View>
  );
}

const Hint = (props: { children: string }) => (
  <Tooltip style={{ paddingVertical: 5, paddingHorizontal: 9, borderRadius: 7, backgroundColor: page().water, boxShadow: "0 3px 12px rgba(0, 0, 0, 0.22)" }}><Text style={{ fontSize: 12, color: page().text }}>{props.children}</Text></Tooltip>
);

/** 空格看的大图。 */
function Large(props: { item: Item }) {
  const { item } = props;
  const text = resource(() => (hasText(item) ? fullText(item.id) : item.text));
  const picture = resource(() => (seen(item) ? clipboard.image(item.id, 1800).catch(() => null) : null));
  return (
    <View style={{ ...(hasText(item) || item.kind === "file" ? { maxHeight: "100%" } : { flex: 1 }), borderRadius: 16, overflow: "hidden", backgroundColor: item.kind === "color" ? item.text.trim() : page().water, boxShadow: "0 12px 40px rgba(0, 0, 0, 0.22)" }}>
      {item.kind === "image" ? <If when={picture()}>{(src) => <Image src={src()} style={{ flex: 1, margin: 16, objectFit: "contain" }} />}</If>
        : item.kind === "color" ? null
        : item.kind === "file" ? (
          <View style={{ padding: 24, gap: 16, alignItems: "center" }}>
            <If when={picture()}>{(src) => <Image src={src()} style={{ width: "100%", height: 320, objectFit: "scale-down" }} />}</If>
            <Text style={{ fontSize: 14, lineHeight: 21, numberOfLines: 6, userSelect: "text", color: page().text }}>{item.text}</Text>
          </View>
        ) : <Scroll style={{ flexShrink: 1 }}><Text style={{ padding: 24, fontSize: 15, lineHeight: 24, userSelect: "text", color: page().text }}>{shown(item.id, (text() ?? "").slice(0, 20_000))}</Text></Scroll>}
    </View>
  );
}

/** 分组的名字，在它自己那一行里写。 */
function GroupName(props: { value: string; done: (name: string) => void }) {
  const name = signal(untracked(() => props.value));
  return (
    <Input
      autoFocus
      autoCorrect={false}
      accessibilityLabel={say("分组的名字", "Group name")}
      placeholder={say("分组的名字", "Group name")}
      value={name()}
      onChange={({ value }) => name.set(value)}
      onSubmit={() => props.done(name())}
      onBlur={() => props.done(name())}
      style={{ height: 32, paddingHorizontal: 12, borderRadius: 9, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }}
    />
  );
}

/** 第一次用：记到东西了，让用户挑一种打开的样子，当场试。 */
function Welcome(props: { done: () => void }) {
  return (
    <Sheet style={{ marginHorizontal: EDGE, marginBottom: 12, padding: 18, gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ flex: 1, fontSize: 15, fontWeight: 600, color: page().text }}>{say("复制的都记在这里了。以后想怎么打开它？", "Your copies are here. How should it open from now on?")}</Text>
        <Act title={say("试一下", "Try it")} onPress={() => openCommand("history")} />
        <Act strong title={say("就这样", "Done")} onPress={props.done} />
      </View>
      <Shapes />
    </Sheet>
  );
}

/** 链接的网站名。 */
const site = (link: string) => link.replace(/^\w+:(\/\/)?(www\.)?/i, "").split(/[/?#]/)[0]!;

interface CardProps {
  item: Item;
  width: number;
  height: number;
  on: boolean;
  /** 选了几条时，它第几个粘贴；`0` 是没选。 */
  nth: number;
  press: (event: PressEvent) => void;
  menu: (event: ContextMenuEvent) => void;
  /** 拖着走的是哪几条。 */
  carried: string[];
  /** 别的卡片放到这张上，给置顶排顺序用。 */
  drop?: (id: string) => void;
}
function Card(props: CardProps) {
  const item = () => props.item;
  const { kind, id } = props.item; // 内容相同编号才相同，所以种类不会变
  const picture = resource(() => (seen(props.item) ? thumbnail(id, 480).catch(() => null) : null));
  const body = () => shown(id, item().text).trim();
  const low = () => props.height === CARD.low;
  const color = kind === "color" && /^#[0-9a-f]{6}$/i.test(props.item.text.trim()) ? props.item.text.trim() : null;
  return (
    <View
      role="option"
      accessibilityLabel={titleOf(item())}
      accessibilityState={{ selected: props.on }}
      onPress={props.press}
      onContextMenu={props.menu}
      dragValue={props.carried}
      onTouchStart={() => clipboard.drag(props.carried)}
      dragPreview={<View style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: page().water, boxShadow: "0 6px 18px rgba(0, 0, 0, 0.24)" }}><Text style={{ maxWidth: 200, fontSize: 13, numberOfLines: 1, color: page().text }}>{props.carried.length > 1 ? say(`${props.carried.length} 条`, `${props.carried.length} items`) : titleOf(item())}</Text></View>}
      canDrop={(value) => props.drop !== undefined && (value as string[]).length === 1}
      onDrop={({ value }) => props.drop?.((value as string[])[0]!)}
      hoverStyle={{ boxShadow: props.on ? `0 0 0 3px ${accent()}` : `0 6px 18px rgba(0, 0, 0, 0.14)` }}
      style={{ width: props.width, height: props.height, borderRadius: 14, overflow: "hidden", backgroundColor: page().water, boxShadow: props.on ? `0 0 0 3px ${accent()}` : "0 1px 2px rgba(0, 0, 0, 0.08)" }}
    >
      <View style={{ flex: 1, overflow: "hidden", backgroundColor: kind === "color" ? item().text.trim() : kind === "image" ? page().shore : "transparent" }}>
        {kind === "image" ? <If when={picture()}>{(src) => <Image src={src()} style={{ width: props.width, height: props.height - CARD.foot, objectFit: "cover" }} />}</If>
          : kind === "color" ? <Text style={{ padding: low() ? 12 : 14, fontSize: low() ? 15 : 17, fontWeight: 600, fontFamily: "ui-monospace", color: color ? inkOn(color) : page().text }}>{item().text.trim()}</Text>
          : kind === "link" ? (
            <View style={{ paddingTop: low() ? 11 : 14, paddingHorizontal: 14, gap: low() ? 2 : 6 }}>
              <Text style={{ fontSize: low() ? 14 : 15, fontWeight: 600, numberOfLines: 1, color: accent() }}>{item().name || site(body())}</Text>
              <Text style={{ fontSize: 12, lineHeight: 17, numberOfLines: low() ? 1 : 3, color: page().sub }}>{body()}</Text>
            </View>
          ) : kind === "file" ? (
            <View style={{ flex: 1, paddingHorizontal: 14, paddingTop: low() ? 0 : 14, gap: 10, flexDirection: low() ? "row" : "column", alignItems: low() ? "center" : "flex-start" }}>
              <If when={picture()} else={<Symbol name="doc.fill" size={low() ? 22 : 30} color={fade(accent(), 0.75)} />}>
                {(src) => <Image src={src()} style={{ width: low() ? 40 : 60, height: low() ? 44 : 60, borderRadius: 4, objectFit: "contain" }} />}
              </If>
              <Text style={{ flexShrink: 1, fontSize: 13, fontWeight: 500, numberOfLines: 2, color: page().text }}>{titleOf(item())}</Text>
            </View>
          ) : (
            <View style={{ paddingTop: low() ? 11 : 14, paddingHorizontal: 14, gap: 4 }}>
              <If when={item().name}>{(name) => <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{name()}</Text>}</If>
              <Text style={{ fontSize: 13, lineHeight: 19, numberOfLines: low() ? 2 : item().name ? 3 : 5, color: page().text }}>{body()}</Text>
            </View>
          )}
      </View>
      <View style={{ height: CARD.foot, paddingHorizontal: 12, gap: 6, flexDirection: "row", alignItems: "center" }}>
        <AppIcon app={item().source} size={15} />
        <Text style={{ flex: 1, fontSize: 11, numberOfLines: 1, color: page().sub }}>{icons()[item().source] ? ago(item().at) : [item().sourceName, ago(item().at)].filter(Boolean).join(say("，", ", "))}</Text>
        <If when={item().pinned && !props.nth}><Symbol name="pin.fill" size={10} color={accent()} /></If>
      </View>
      <If when={props.nth > 0}>
        <View style={{ position: "absolute", right: 8, bottom: 4, minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: accent(), pointerEvents: "none" }}>
          <Text style={{ fontSize: 12, fontWeight: 700, color: inkOn(accent()) }}>{String(props.nth)}</Text>
        </View>
      </If>
    </View>
  );
}

interface InspectorProps {
  item: Item;
  group?: string;
  /** 正在改要粘贴的内容。 */
  editing: boolean;
  close: () => void;
  /** 名字的输入框，给“改名”用。 */
  handle: (input: InputRef) => void;
  /** 能做的事：第一件是粘贴，最后一件是删除。 */
  deeds: () => Deed[];
}
function Inspector(props: InspectorProps) {
  const item = () => props.item;
  const { id, kind } = props.item;
  const name = signal(props.item.name);
  const text = resource(() => (kind === "file" ? "" : fullText(id)));
  const picture = resource(() => (seen(props.item) ? clipboard.image(id, 900).catch(() => null) : null));
  const files = resource(() => (kind === "file" ? clipboard.files(id) : []));
  const facts = (): [string, string][] => [
    [say("来自", "From"), item().sourceName], [say("时间", "Copied"), ago(item().at)],
    kind === "image" ? [say("尺寸", "Dimensions"), `${item().width ?? "?"} × ${item().height ?? "?"}`] : kind === "file" ? [say("文件", "Files"), String(files()?.length || 1)] : [say("字数", "Characters"), String(text()?.length ?? 0)],
    [say("大小", "Size"), bytes(item().size)],
    ...(props.group ? [[say("分组", "Group"), props.group] as [string, string]] : []),
    ...(stays(item()) ? [[say("留到", "Kept until"), stays(item())] as [string, string]] : []),
  ];
  const save = async () => {
    await rename(item(), name());
    await renameKey({ ...item(), name: name().trim() });
  };
  const secret = () => isSecret(text() ?? "");
  /** 只改这一次粘贴的内容。 */
  const draft = linkedSignal(() => text() ?? "");
  return (
    <View style={{ width: SIDE, borderLeftWidth: 1, borderColor: page().shore }}>
      <Scroll style={{ flex: 1 }}>
        <View style={{ padding: 18, paddingTop: 16, gap: 14 }}>
          <Input
            ref={(node) => props.handle(node)}
            autoCorrect={false}
            accessibilityLabel={say("名字", "Name")}
            placeholder={say("起个名字，就一直留着", "Name it to keep it for good")}
            value={name()}
            onChange={({ value }) => name.set(value)}
            onBlur={() => name() === item().name || void perform(save)}
            onSubmit={() => void perform(save)}
            style={{ height: 30, fontSize: 15, fontWeight: 600, color: page().text, placeholderColor: page().sub }}
          />
          <If when={picture()}>{(src) => <Sheet><Image src={src()} style={{ width: SIDE - 36, height: 190, objectFit: kind === "file" ? "scale-down" : "contain" }} /></Sheet>}</If>
          <If when={kind === "color"}><View style={{ height: 110, borderRadius: 14, backgroundColor: item().text.trim() }} /></If>
          <If when={!props.editing} else={
            <View style={{ gap: 8 }}>
              <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("只改这一次粘贴的内容，原来的记录不变", "Changes only what you paste now. The saved item stays as it is")}</Text>
              <Input testID="edit" autoFocus multiline autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("要粘贴的内容", "Text to paste")} value={draft()} onChange={({ value }) => draft.set(value)} style={{ height: 240, padding: 12, borderRadius: 14, fontSize: 13, lineHeight: 20, color: page().text, backgroundColor: page().water }} />
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Act strong title={say("粘贴改过的", "Paste the edited text")} onPress={() => { const now = draft(); props.close(); return perform(() => paste({ text: now })); }} />
                <Act title={say("取消", "Cancel")} onPress={props.close} />
              </View>
            </View>
          }>
            <If when={text()}>
              {(full) => <Sheet style={{ padding: 14 }}><Text style={{ userSelect: "text", fontSize: 13, lineHeight: 20, numberOfLines: 24, color: page().text }}>{shown(id, full().slice(0, 4000))}</Text></Sheet>}
            </If>
          </If>
          <If when={kind === "link" || (secret() && !props.editing)}>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <If when={kind === "link"}><Act title={say("打开链接", "Open link")} symbol="arrow.up.forward" onPress={() => perform(() => openIt(item()))} /></If>
              <If when={secret()}><Act title={isOpen(id) ? say("打码显示", "Hide the secret") : say("显示完整内容", "Show the secret")} symbol={isOpen(id) ? "eye.slash" : "eye"} onPress={() => flip(id)} /></If>
            </View>
          </If>
          <If when={files()?.length}>
            <Sheet style={{ padding: 14, gap: 8 }}>
              <Each of={files() ?? []} key={(file) => file.path}>
                {(file) => (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: file().exists ? page().text : page().sub }}>{file().exists ? file().path : say(`${file().path}（原文件已不在）`, `${file().path} (gone)`)}</Text>
                    <If when={file().exists}><Act bare title={say("在访达里显示", "Show in Finder")} symbol="magnifyingglass" onPress={() => perform(() => reveal(file().path))} /></If>
                  </View>
                )}
              </Each>
            </Sheet>
          </If>
          <View style={{ gap: 7 }}>
            <Each of={facts()} key="index">
              {(fact) => (
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <Text style={{ width: 76, fontSize: 12, color: page().sub }}>{fact()[0]}</Text>
                  <Text style={{ flex: 1, fontSize: 12, color: page().text }}>{fact()[1]}</Text>
                </View>
              )}
            </Each>
            <If when={item().pinned}>
              <View style={{ marginTop: 4, flexDirection: "row", gap: 10 }}>
                <Text style={{ width: 76, height: 28, lineHeight: 28, fontSize: 12, color: page().sub }}>{say("快捷键", "Shortcut")}</Text>
                <View style={{ flex: 1, gap: 4 }}><KeyBox id={keyOf(id)} label={say("按一下就贴这一条", "Shortcut that pastes this item")} save={(keys) => setKey(item(), keys)} /></View>
              </View>
            </If>
          </View>
        </View>
      </Scroll>
      <View style={{ height: 56, paddingHorizontal: 14, gap: 8, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
        <Act strong title={say("粘贴", "Paste")} symbol="arrow.turn.down.left" onPress={() => perform(props.deeds()[0]!.run)} />
        <Act title={say("复制", "Copy")} onPress={() => perform(props.deeds().find((one) => one.shortcut === "mod+c")!.run)} />
        <View style={{ flex: 1 }} />
        <Act bare title={item().pinned ? say("取消置顶", "Unpin") : say("置顶", "Pin")} on={item().pinned === 1} symbol={item().pinned ? "pin.fill" : "pin"} onPress={() => perform(async () => { if (item().pinned) await dropKey(id); await pin(id, !item().pinned); })} />
        <Act bare title={say("更多", "More")} symbol="ellipsis.circle" onPress={() => Menu.popup(menuOf(props.deeds()))} />
        <Act bare title={say("删除", "Delete")} symbol="trash" onPress={() => perform(props.deeds().at(-1)!.run)} />
      </View>
    </View>
  );
}
