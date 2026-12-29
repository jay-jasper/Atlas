// 剪贴板库：像翻相册一样翻复制过的东西。左边挑类型和来源，中间按天排的卡片，右边看全文、改名、动手。
import { accent, Act, clipboard, Desk, DeskBar, fade, inkOn, Nothing, page, perform, say, SearchBox, Sheet, SideHead, SideItem, Symbol } from "atlas-sdk";
import { computed, Image, type InputRef, keymap, List, type PressEvent, resource, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { ago, bytes, dayOf, type Filter, FILTERS, find, fullText, type Item, pin, remove, rename, totals, version } from "./history";
import { KIND_NAMES, thumbnail, titleOf } from "./look";
import { Rules } from "./Rules";

const SYMBOLS: Record<Filter, string> = { all: "tray.full", pinned: "pin", text: "text.alignleft", link: "link", color: "paintpalette", image: "photo", file: "doc" };
const CARD = { least: 190, height: 148, gap: 14 };
const EDGE = 22;
const SIDE = 300;

export function Library(props: { /** 一打开就到设置。 */ rules?: boolean; copy: (item: Item) => Promise<void>; together: (items: Item[]) => Promise<void> }) {
  const filter = signal<Filter>("all");
  const rules = signal(props.rules === true);
  const source = signal<string | undefined>(undefined);
  const text = signal("");
  const width = signal(800);
  const picked = signal<string[]>([]);
  let box: InputRef | undefined;
  const items = resource(() => ({ text: text(), kind: filter(), source: source(), version: version() }), (q) => find(q.text, q.kind, true, q.source));
  const sums = resource(() => ({ version: version() }), totals);
  const chosen = computed(() => (items() ?? []).filter((item) => picked().includes(item.id)));
  const columns = () => Math.max(1, Math.floor((width() - EDGE * 2 + CARD.gap) / (CARD.least + CARD.gap)));
  /** 每天一个标题，下面一行行卡片。 */
  const rows = computed(() => {
    const out: ({ id: string; day: string } | { id: string; cards: Item[] })[] = [];
    let day = "";
    for (const item of items() ?? []) {
      const at = dayOf(item.at);
      if (at !== day) out.push({ id: `day ${(day = at)}`, day: at });
      const last = out.at(-1)!;
      if ("cards" in last && last.cards.length < columns()) last.cards.push(item);
      else out.push({ id: item.id, cards: [item] });
    }
    return out;
  });
  const press = (item: Item, event: PressEvent) => {
    if (event.modifiers.platform || event.modifiers.control) return picked.update((all) => (all.includes(item.id) ? all.filter((id) => id !== item.id) : [...all, item.id]));
    if (event.modifiers.shift && picked().length) {
      const all = items() ?? [];
      const [a, b] = [all.findIndex((one) => one.id === picked()[0]), all.indexOf(item)].sort((x, y) => x - y) as [number, number];
      return picked.set(all.slice(a, b + 1).map((one) => one.id));
    }
    if (event.clickCount === 2) return void perform(() => props.copy(item));
    picked.set([item.id]);
  };
  const drop = async () => {
    const ids = chosen().map((item) => item.id);
    picked.set([]);
    await remove(ids);
  };
  const go = (kind: Filter, from?: string) => {
    rules.set(false);
    filter.set(kind);
    source.set(from);
    picked.set([]);
  };
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+f", () => box?.focus(), here);
  keymap.bind("escape", () => (picked().length ? picked.set([]) : text.set("")), here);
  const title = () => (source() === undefined ? KIND_NAMES[filter()]() : (sums()?.sources.find((one) => one.source === source())?.name ?? ""));

  return (
    <Desk
      side={
        <>
          <View role="tablist" style={{ gap: 2 }}>
            <Each of={FILTERS}>
              {(kind) => <SideItem title={KIND_NAMES[kind()]()} symbol={SYMBOLS[kind()]} count={sums()?.kinds[kind()] ?? 0} on={!rules() && source() === undefined && filter() === kind()} onPress={() => go(kind())} />}
            </Each>
          </View>
          <If when={sums()?.sources.length}>
            <SideHead>{say("从哪里复制的", "Copied from")}</SideHead>
            <Each of={sums()?.sources ?? []} key={(one) => one.source}>
              {(one) => <SideItem title={one().name || say("不知道", "Unknown")} symbol="app" count={one().n} on={!rules() && source() === one().source} onPress={() => go("all", one().source)} />}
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
          <DeskBar title={title()} note={sums() ? say(`${items()?.length ?? 0} 条，一共占 ${bytes(sums()!.size)}`, `${items()?.length ?? 0} items, ${bytes(sums()!.size)} in total`) : ""}>
            <SearchBox handle={(node) => (box = node)} label={say("搜内容、图里的字、拼音", "Search text, words in images")} width={230} value={text()} onChange={text.set} />
          </DeskBar>
          <If when={rows().length} else={
            <If when={items() !== undefined}>
              <Nothing
                symbol={text() ? "magnifyingglass" : SYMBOLS[filter()]}
                title={text() ? say(`没有“${text()}”`, `No results for “${text()}”`) : say("这里还没有东西", "Nothing here yet")}
                note={text() ? undefined : say("去别的应用里复制点什么，就会出现在这里", "Copy something in any app and it shows up here")}
              />
            </If>
          }>
            <List each={rows()} keyExtractor={(row) => row.id} estimatedItemSize={CARD.height + CARD.gap} role="listbox" style={{ flex: 1 }}>
              {(row) => {
                const one = row();
                return "day" in one
                  ? <Text role="header" style={{ height: 34, paddingTop: 8, paddingHorizontal: EDGE, fontSize: 13, fontWeight: 600, color: page().text }}>{one.day}</Text>
                  : (
                    <View style={{ height: CARD.height + CARD.gap, paddingHorizontal: EDGE, gap: CARD.gap, flexDirection: "row" }}>
                      <Each of={(row() as { cards: Item[] }).cards} key={(item) => item.id}>
                        {(item) => <Card item={item()} width={(width() - EDGE * 2 - CARD.gap * (columns() - 1)) / columns()} on={picked().includes(item().id)} press={(event) => press(item(), event)} />}
                      </Each>
                    </View>
                  );
              }}
            </List>
          </If>
          <If when={chosen().length > 1}>
            <View style={{ position: "absolute", left: 0, right: 0, bottom: 18, alignItems: "center" }}>
              <View style={{ paddingLeft: 18, paddingRight: 8, height: 44, gap: 10, borderRadius: 22, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: "0 8px 28px rgba(0, 0, 0, 0.24)" }}>
                <Text style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say(`选了 ${chosen().length} 条`, `${chosen().length} selected`)}</Text>
                <Act title={say("合并复制", "Copy together")} strong onPress={() => perform(() => props.together(chosen()))} />
                <Act title={say("删除", "Delete")} onPress={() => perform(drop)} />
              </View>
            </View>
          </If>
        </View>
        <If when={chosen().length === 1}>
          <Each of={[chosen()[0]!]} key={(item) => item.id}>{(item) => <Inspector item={item()} copy={() => perform(() => props.copy(item()))} drop={() => perform(drop)} />}</Each>
        </If>
      </View>
      </If>
    </Desk>
  );
}

/** 链接的网站名。 */
const site = (link: string) => link.replace(/^\w+:(\/\/)?(www\.)?/i, "").split(/[/?#]/)[0]!;

function Card(props: { item: Item; width: number; on: boolean; press: (event: PressEvent) => void }) {
  const item = () => props.item;
  const { kind, id } = props.item; // 内容相同编号才相同，所以种类不会变
  const picture = resource(() => (kind === "image" ? thumbnail(id, 480) : null));
  const color = kind === "color" && /^#[0-9a-f]{6}$/i.test(props.item.text.trim()) ? props.item.text.trim() : null;
  return (
    <View
      role="option"
      accessibilityLabel={titleOf(item())}
      accessibilityState={{ selected: props.on }}
      onPress={props.press}
      hoverStyle={{ boxShadow: props.on ? `0 0 0 3px ${accent()}` : `0 6px 18px rgba(0, 0, 0, 0.14)` }}
      style={{ width: props.width, height: CARD.height, borderRadius: 14, overflow: "hidden", backgroundColor: page().water, boxShadow: props.on ? `0 0 0 3px ${accent()}` : "0 1px 2px rgba(0, 0, 0, 0.08)" }}
    >
      <View style={{ flex: 1, overflow: "hidden", backgroundColor: kind === "color" ? item().text.trim() : kind === "image" ? page().shore : "transparent" }}>
        {kind === "image" ? <If when={picture()}>{(src) => <Image src={src()} style={{ width: props.width, height: CARD.height - 30, objectFit: "cover" }} />}</If>
          : kind === "color" ? <Text style={{ padding: 14, fontSize: 17, fontWeight: 600, fontFamily: "ui-monospace", color: color ? inkOn(color) : page().text }}>{item().text.trim()}</Text>
          : kind === "link" ? (
            <View style={{ padding: 14, gap: 6 }}>
              <Text style={{ fontSize: 15, fontWeight: 600, numberOfLines: 1, color: accent() }}>{item().name || site(item().text.trim())}</Text>
              <Text style={{ fontSize: 12, lineHeight: 17, numberOfLines: 3, color: page().sub }}>{item().text.trim()}</Text>
            </View>
          ) : kind === "file" ? (
            <View style={{ flex: 1, padding: 14, gap: 10 }}>
              <View style={{ flexDirection: "row" }}><Symbol name="doc.fill" size={30} color={fade(accent(), 0.75)} /></View>
              <Text style={{ fontSize: 13, fontWeight: 500, numberOfLines: 2, color: page().text }}>{titleOf(item())}</Text>
            </View>
          ) : (
            <View style={{ padding: 14, gap: 4 }}>
              <If when={item().name}>{(name) => <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{name()}</Text>}</If>
              <Text style={{ fontSize: 13, lineHeight: 19, numberOfLines: item().name ? 3 : 5, color: page().text }}>{item().text.trim()}</Text>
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

function Inspector(props: { item: Item; copy: () => void; drop: () => void }) {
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
  ];
  return (
    <View style={{ width: SIDE, borderLeftWidth: 1, borderColor: page().shore }}>
      <Scroll style={{ flex: 1 }}>
        <View style={{ padding: 18, paddingTop: 16, gap: 14 }}>
          <Input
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
          <If when={text()}>
            {(full) => <Sheet style={{ padding: 14 }}><Text style={{ userSelect: "text", fontSize: 13, lineHeight: 20, numberOfLines: 24, color: page().text }}>{full().slice(0, 4000)}</Text></Sheet>}
          </If>
          <If when={files()?.length}>
            <Sheet style={{ padding: 14, gap: 8 }}>
              <Each of={files() ?? []} key={(file) => file.path}>
                {(file) => <Text style={{ fontSize: 12, lineHeight: 17, color: file().exists ? page().text : page().sub }}>{file().exists ? file().path : say(`${file().path}（原文件已不在）`, `${file().path} (gone)`)}</Text>}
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
        <Act strong title={say("复制", "Copy")} symbol="doc.on.doc" onPress={props.copy} />
        <Act title={item().pinned ? say("取消置顶", "Unpin") : say("置顶", "Pin")} on={item().pinned === 1} symbol="pin" onPress={() => perform(() => pin(id, !item().pinned))} />
        <View style={{ flex: 1 }} />
        <Act bare title={say("删除", "Delete")} symbol="trash" onPress={props.drop} />
      </View>
    </View>
  );
}
