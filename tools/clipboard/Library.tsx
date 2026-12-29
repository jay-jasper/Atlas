// 剪贴板库：像翻相册一样翻复制过的东西。左边挑类型、分组和来源，中间按天排的卡片，右边看全文、改名、动手。
import { accent, Act, clipboard, Desk, DeskBar, fade, inkOn, Nothing, openCommand, page, perform, say, SearchBox, Sheet, SideHead, SideItem, Symbol, toast } from "atlas-sdk";
import { type ContextMenuEvent, computed, effect, Image, type InputRef, keymap, linkedSignal, List, type ListRef, type PressEvent, resource, Scroll, signal, Storage, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { Menu, type MenuItem } from "nsh/desktop";
import { type Deed, deedsFor, openIt, paste, reveal, toSnippet } from "./actions";
import { addGroup, ago, bytes, dayOf, type Filter, FILTERS, find, fullText, type Group, groups, type Item, movePin, narrowed, PAGE, pin, putIn, removeGroup, rename, renameGroup, type Scope, totals, version, WHENS } from "./history";
import { hasText, KIND_NAMES, thumbnail, titleOf, WHEN_NAMES } from "./look";
import { Rules, Shapes } from "./Rules";
import { flip, isOpen, isSecret, shown } from "./secret";

const SYMBOLS: Record<Filter, string> = { all: "tray.full", pinned: "pin", text: "text.alignleft", link: "link", color: "paintpalette", image: "photo", file: "doc" };
const CARD = { least: 190, height: 148, gap: 14 };
const EDGE = 22;
const SIDE = 300;
/** 第一次用的那一条看过了。 */
const MET = "met";
const ARROWS = ["up", "down", "left", "right"] as const;

/** 右键菜单和“更多”：按用、整理、删除分成几段。 */
const menuOf = (deeds: Deed[]): MenuItem[] => deeds.flatMap((deed, i) => [
  ...(i && deed.part !== deeds[i - 1]!.part ? [{ type: "separator" } as const] : []),
  { label: deed.title, shortcut: i ? deed.shortcut : "enter", onSelect: () => void perform(deed.run) },
]);

export function Library(props: { /** 一打开就到设置。 */ rules?: boolean }) {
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
  const chosen = computed(() => items().filter((item) => picked().includes(item.id)));
  const columns = () => Math.max(1, Math.floor((width() - EDGE * 2 + CARD.gap) / (CARD.least + CARD.gap)));
  const byHand = () => scope().kind === "pinned";
  /** 每天一个标题，下面一行行卡片。置顶的照用户排的顺序，不分天。 */
  const rows = computed(() => {
    const out: ({ id: string; day: string } | { id: string; cards: Item[] })[] = [];
    let day = "";
    for (const item of items()) {
      const at = byHand() ? "" : dayOf(item.at);
      if (at !== day) out.push({ id: `day ${(day = at)}`, day: at });
      const last = out.at(-1);
      if (last && "cards" in last && last.cards.length < columns()) last.cards.push(item);
      else out.push({ id: item.id, cards: [item] });
    }
    return out;
  });
  const press = (item: Item, event: PressEvent) => {
    if (event.modifiers.platform || event.modifiers.control) return picked.update((all) => (all.includes(item.id) ? all.filter((id) => id !== item.id) : [...all, item.id]));
    if (event.modifiers.shift && picked().length) {
      const all = items();
      const [a, b] = [all.findIndex((one) => one.id === picked()[0]), all.findIndex((one) => one.id === item.id)].sort((x, y) => x - y) as [number, number];
      return picked.set(all.slice(Math.max(a, 0), b + 1).map((one) => one.id));
    }
    if (event.clickCount === 2) return void perform(() => paste({ id: item.id }, item));
    picked.set([item.id]);
  };
  /** 方向键按卡片的位置走；还没选过就从第一张开始。 */
  const step = (key: (typeof ARROWS)[number]) => {
    const lines = rows().flatMap((row, at) => ("cards" in row ? [{ at, cards: row.cards }] : []));
    const y = lines.findIndex(({ cards }) => cards.some((one) => one.id === picked().at(-1)));
    const x = lines[y]?.cards.findIndex((one) => one.id === picked().at(-1)) ?? 0;
    const to = y < 0 ? 0 : key === "up" || (key === "left" && x === 0) ? y - 1 : key === "down" || (key === "right" && x === lines[y]!.cards.length - 1) ? y + 1 : y;
    const line = lines[to];
    if (!line) return;
    const next = y < 0 ? 0 : to === y ? x + (key === "right" ? 1 : -1) : key === "left" ? line.cards.length - 1 : key === "right" ? 0 : Math.min(x, line.cards.length - 1);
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
  const deeds = (all: Item[]): Deed[] => {
    const [first] = all;
    if (!first) return [];
    const main = deedsFor(first, all, ways);
    return all.length === 1 && hasText(first) ? [...main.slice(0, -1), toSnippet(first), main.at(-1)!] : main;
  };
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
  keymap.bind("escape", () => (naming() ? naming.set(null) : editing() ? editing.set(null) : picked().length ? picked.set([]) : text.set("")), here);
  keymap.bind("mod+a", () => rules() || picked.set(items().map((item) => item.id)), quiet);
  for (const key of ARROWS) keymap.bind(key, () => rules() || step(key), { ...quiet, repeat: true });
  // 选了什么，回车和各个快捷键就对它做；设置那一页里不算
  effect(() => {
    if (rules()) return;
    deeds(chosen()).forEach(({ shortcut, run }, i) => {
      const key = i ? shortcut : "enter";
      if (key) keymap.bind(key, () => void perform(run), { ...quiet, overFocused: "pointer" });
    });
  });
  const shelf = () => shelves()?.find((one) => one.id === scope().group);
  const title = () => shelf()?.name ?? (scope().source === undefined ? KIND_NAMES[scope().kind]() : (sums()?.sources.find((one) => one.source === scope().source)?.name ?? ""));
  /** 右栏打开、窗口又小时，顶上那排放不下：标题截短，日期只留图标。 */
  const tight = () => width() < 640;
  const heading = () => {
    const [name, most] = [[...title()], tight() ? 8 : 11];
    return name.length > most ? `${name.slice(0, most).join("")}…` : title();
  };
  const plain = () => scope().source === undefined && scope().group === undefined;
  const Naming = () => <GroupName value={naming()?.group?.name ?? ""} done={(name) => void perform(() => saveName(name))} />;

  return (
    <Desk
      side={
        <>
          <View role="tablist" style={{ gap: 2 }}>
            <Each of={FILTERS}>
              {(kind) => <SideItem title={KIND_NAMES[kind()]()} symbol={SYMBOLS[kind()]} count={sums()?.kinds[kind()] ?? 0} on={!rules() && plain() && scope().kind === kind()} onPress={() => go({ kind: kind() })} />}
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
          <If when={sums()?.sources.length}>
            <SideHead>{say("从哪里复制的", "Copied from")}</SideHead>
            <Each of={sums()?.sources ?? []} key={(one) => one.source}>
              {(one) => <SideItem title={one().name || say("不知道", "Unknown")} symbol="app" count={one().n} on={!rules() && scope().source === one().source} onPress={() => go({ kind: "all", source: one().source })} />}
            </Each>
          </If>
          <View style={{ height: 14 }} />
          <SideItem title={say("设置", "Settings")} symbol="slider.horizontal.3" on={rules()} onPress={() => rules.set(true)} />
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
          <If when={fresh() && sums()?.kinds.all}><Welcome done={greeted} /></If>
          <If when={rows().length} else={
            <If when={found() !== undefined}>
              <Nothing
                symbol={text() ? "magnifyingglass" : shelf() ? "folder" : SYMBOLS[scope().kind]}
                title={text() ? say(`没有“${text()}”`, `No results for “${text()}”`) : sums()?.kinds.all ? say("这里还没有东西", "Nothing here yet") : say("去别的应用里复制一句话", "Copy a sentence in another app")}
                note={text() ? undefined : shelf() ? say("把卡片拖到左边的分组上，或者选中后按 ⌘G", "Drag cards onto the group on the left, or select some and press ⌘G") : scope().when ? say("换个时间再看看", "Try another date") : say("再回到这里，就能看见它出现", "Come back here and watch it show up")}
              />
            </If>
          }>
            <List ref={list} each={rows()} keyExtractor={(row) => row.id} estimatedItemSize={CARD.height + CARD.gap} onLoadMore={more} role="listbox" style={{ flex: 1 }}>
              {(row) => {
                const one = row();
                return "day" in one
                  ? <Text role="header" style={{ height: 34, paddingTop: 8, paddingHorizontal: EDGE, fontSize: 13, fontWeight: 600, color: page().text }}>{one.day}</Text>
                  : (
                    <View style={{ height: CARD.height + CARD.gap, paddingHorizontal: EDGE, gap: CARD.gap, flexDirection: "row" }}>
                      <Each of={(row() as { cards: Item[] }).cards} key={(item) => item.id}>
                        {(item) => (
                          <Card
                            item={item()}
                            width={(width() - EDGE * 2 - CARD.gap * (columns() - 1)) / columns()}
                            on={picked().includes(item().id)}
                            press={(event) => press(item(), event)}
                            menu={(event) => {
                              if (!picked().includes(item().id)) picked.set([item().id]);
                              void Menu.popup(menuOf(deeds(chosen())), event.pagePosition);
                            }}
                            carried={picked().includes(item().id) ? picked() : [item().id]}
                            drop={byHand() ? (id) => void perform(() => movePin(id, item().id)) : undefined}
                          />
                        )}
                      </Each>
                    </View>
                  );
              }}
            </List>
          </If>
          <If when={chosen().length > 1}>
            <View style={{ position: "absolute", left: 0, right: 0, bottom: 18, alignItems: "center" }}>
              <View style={{ paddingLeft: 18, paddingRight: 8, height: 44, gap: 8, borderRadius: 22, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: "0 8px 28px rgba(0, 0, 0, 0.24)" }}>
                <Text style={{ marginRight: 4, fontSize: 13, fontWeight: 600, color: page().text }}>{say(`选了 ${chosen().length} 条`, `${chosen().length} selected`)}</Text>
                <Each of={[[say("合并粘贴", "Paste together"), 0], [say("一条条粘贴", "Paste one by one"), 1], [say("合并复制", "Copy together"), 2]] as [string, number][]} key="index">
                  {(one, i) => <Act title={one()[0]} strong={i() === 0} onPress={() => perform(deeds(chosen())[one()[1]]!.run)} />}
                </Each>
                <Act bare title={say("放进分组", "Add to a group")} symbol="folder.badge.plus" onPress={() => ways.group(chosen())} />
                <Act bare title={say("删除", "Delete")} symbol="trash" onPress={() => perform(deeds(chosen()).at(-1)!.run)} />
              </View>
            </View>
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
  on: boolean;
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
  const picture = resource(() => (kind === "image" ? thumbnail(id, 480) : null));
  const body = () => shown(id, item().text).trim();
  const color = kind === "color" && /^#[0-9a-f]{6}$/i.test(props.item.text.trim()) ? props.item.text.trim() : null;
  return (
    <View
      role="option"
      accessibilityLabel={titleOf(item())}
      accessibilityState={{ selected: props.on }}
      onPress={props.press}
      onContextMenu={props.menu}
      dragValue={props.carried}
      dragPreview={<View style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: page().water, boxShadow: "0 6px 18px rgba(0, 0, 0, 0.24)" }}><Text style={{ maxWidth: 200, fontSize: 13, numberOfLines: 1, color: page().text }}>{props.carried.length > 1 ? say(`${props.carried.length} 条`, `${props.carried.length} items`) : titleOf(item())}</Text></View>}
      canDrop={(value) => props.drop !== undefined && (value as string[]).length === 1}
      onDrop={({ value }) => props.drop?.((value as string[])[0]!)}
      hoverStyle={{ boxShadow: props.on ? `0 0 0 3px ${accent()}` : `0 6px 18px rgba(0, 0, 0, 0.14)` }}
      style={{ width: props.width, height: CARD.height, borderRadius: 14, overflow: "hidden", backgroundColor: page().water, boxShadow: props.on ? `0 0 0 3px ${accent()}` : "0 1px 2px rgba(0, 0, 0, 0.08)" }}
    >
      <View style={{ flex: 1, overflow: "hidden", backgroundColor: kind === "color" ? item().text.trim() : kind === "image" ? page().shore : "transparent" }}>
        {kind === "image" ? <If when={picture()}>{(src) => <Image src={src()} style={{ width: props.width, height: CARD.height - 30, objectFit: "cover" }} />}</If>
          : kind === "color" ? <Text style={{ padding: 14, fontSize: 17, fontWeight: 600, fontFamily: "ui-monospace", color: color ? inkOn(color) : page().text }}>{item().text.trim()}</Text>
          : kind === "link" ? (
            <View style={{ padding: 14, gap: 6 }}>
              <Text style={{ fontSize: 15, fontWeight: 600, numberOfLines: 1, color: accent() }}>{item().name || site(body())}</Text>
              <Text style={{ fontSize: 12, lineHeight: 17, numberOfLines: 3, color: page().sub }}>{body()}</Text>
            </View>
          ) : kind === "file" ? (
            <View style={{ flex: 1, padding: 14, gap: 10 }}>
              <View style={{ flexDirection: "row" }}><Symbol name="doc.fill" size={30} color={fade(accent(), 0.75)} /></View>
              <Text style={{ fontSize: 13, fontWeight: 500, numberOfLines: 2, color: page().text }}>{titleOf(item())}</Text>
            </View>
          ) : (
            <View style={{ padding: 14, gap: 4 }}>
              <If when={item().name}>{(name) => <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{name()}</Text>}</If>
              <Text style={{ fontSize: 13, lineHeight: 19, numberOfLines: item().name ? 3 : 5, color: page().text }}>{body()}</Text>
            </View>
          )}
      </View>
      <View style={{ height: 30, paddingHorizontal: 14, gap: 6, flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 11, numberOfLines: 1, color: page().sub }}>{`${item().sourceName}，${ago(item().at)}`}</Text>
        <If when={item().pinned}><Symbol name="pin.fill" size={10} color={accent()} /></If>
      </View>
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
  const picture = resource(() => (kind === "image" ? clipboard.image(id, 900) : null));
  const files = resource(() => (kind === "file" ? clipboard.files(id) : []));
  const facts = (): [string, string][] => [
    [say("来自", "From"), item().sourceName], [say("时间", "Copied"), ago(item().at)],
    kind === "image" ? [say("尺寸", "Dimensions"), `${item().width ?? "?"} × ${item().height ?? "?"}`] : [say("字数", "Characters"), String(text()?.length ?? 0)],
    [say("大小", "Size"), bytes(item().size)],
    ...(props.group ? [[say("分组", "Group"), props.group] as [string, string]] : []),
  ];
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
            placeholder={say("起个名字，以后好找", "Name it to find it later")}
            value={name()}
            onChange={({ value }) => name.set(value)}
            onBlur={() => name() === item().name || void perform(() => rename(item(), name()))}
            onSubmit={() => void perform(() => rename(item(), name()))}
            style={{ height: 30, fontSize: 15, fontWeight: 600, color: page().text, placeholderColor: page().sub }}
          />
          <If when={picture()}>{(src) => <Sheet><Image src={src()} style={{ width: SIDE - 36, height: 190, objectFit: "contain" }} /></Sheet>}</If>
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
          </View>
        </View>
      </Scroll>
      <View style={{ height: 56, paddingHorizontal: 14, gap: 8, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
        <Act strong title={say("粘贴", "Paste")} symbol="arrow.turn.down.left" onPress={() => perform(props.deeds()[0]!.run)} />
        <Act title={say("复制", "Copy")} onPress={() => perform(props.deeds().find((one) => one.shortcut === "mod+enter")!.run)} />
        <View style={{ flex: 1 }} />
        <Act bare title={item().pinned ? say("取消置顶", "Unpin") : say("置顶", "Pin")} on={item().pinned === 1} symbol={item().pinned ? "pin.fill" : "pin"} onPress={() => perform(() => pin(id, !item().pinned))} />
        <Act bare title={say("更多", "More")} symbol="ellipsis.circle" onPress={() => Menu.popup(menuOf(props.deeds()))} />
        <Act bare title={say("删除", "Delete")} symbol="trash" onPress={() => perform(props.deeds().at(-1)!.run)} />
      </View>
    </View>
  );
}
