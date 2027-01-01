// 自己窗口里的三种样子：光标旁一行一条，底边和侧边一张卡片一条。选中以后旁边出预览。
import { clipboard, colors, Floating, type Frame, frame, type PickProps, say, usePick, words } from "atlas-sdk";
import { accentColor, computed, Image, List, type ListRef, resource, Scroll, signal, Text, View } from "nsh";
import { Menu, type MenuItem } from "nsh/desktop";
import downIcon from "./assets/down.svg";
import pinIcon from "./assets/pin.svg";
import rightIcon from "./assets/right.svg";
import { ago, bytes, FILTERS, fullText, type Group, type Item, narrowed, type Scope, type Source, WHENS } from "./history";
import { hasText, KIND_NAMES, KindIcon, seen, thumbnail, titleOf, WHEN_NAMES } from "./look";
import { isOpen, isSecret, shown } from "./secret";

const accent = () => accentColor() ?? "#0A66D6";

interface ScopeProps {
  scope: Scope;
  choose: (scope: Scope) => void;
  sources: Source[];
  groups: Group[];
}
export interface BoardProps extends PickProps<Item>, ScopeProps {
  empty: string;
  /** 滚到底了，再读一批。 */
  more: () => void;
  /** 置顶的有几条。 */
  pins: number;
}

const FOOT = 30;
const CARD_WIDTH = 178;
/** 侧边卡片里内容多高。 */
const BODY = { image: 150, color: 46, text: 62, link: 42, file: 42 };
/** 一条占多长，横着排的是宽，包括后面的空。 */
const lengthOf = (shape: Frame["shape"], item: Item) =>
  shape === "caret" ? (item.kind === "image" ? 66 : 36) : shape === "bottom" ? CARD_WIDTH + 12 : BODY[item.kind] + FOOT + 10;

export function Board(props: BoardProps) {
  const shape = frame()!.shape; // 开着的时候不会变
  const across = shape === "bottom";
  let list: ListRef | undefined;
  let room = 0;
  const scrolled = signal(0);
  /** 每一条从哪开始。 */
  const starts = computed(() => {
    let at = 0;
    return props.items.map((item) => (at += lengthOf(shape, item)) - lengthOf(shape, item));
  });
  const { index, isOn, press } = usePick(props, (next) => {
    const start = starts()[next]!;
    const end = start + lengthOf(shape, props.items[next]!);
    const to = start < scrolled() ? start : end > scrolled() + room ? end - room : scrolled();
    if (to === scrolled()) return;
    scrolled.set(to);
    list?.scrollToOffset({ offset: to, animated: false });
  });
  const chosen = () => props.items[index()];
  const at = () => {
    if (shape === "caret") return 0;
    const start = (starts()[index()] ?? 0) - scrolled();
    return across ? 16 + start + CARD_WIDTH / 2 : frame()!.top + start;
  };
  return (
    <Floating
      corner={across ? <Chips scope={props.scope} choose={props.choose} sources={props.sources} groups={props.groups} /> : <Kinds scope={props.scope} choose={props.choose} sources={props.sources} groups={props.groups} />}
      cornerWidth={across ? 480 : 104}
      preview={chosen() && (() => <Each of={[chosen()!]} key={(item) => item.id}>{(item) => <Big item={item()} />}</Each>)}
      at={at()}
    >
      <If when={props.items.length} else={<Text style={{ flex: 1, paddingHorizontal: 24, paddingTop: 40, fontSize: 13, textAlign: "center", color: colors().sub }}>{props.loading ? "" : props.empty}</Text>}>
        <List
          ref={list}
          horizontal={across}
          each={props.items}
          keyExtractor={props.id}
          estimatedItemSize={across ? CARD_WIDTH + 12 : shape === "caret" ? 36 : 100}
          role="listbox"
          scrollbar={shape === "side"}
          onLoadMore={props.more}
          onScroll={({ offset }) => scrolled.set(across ? offset.x : offset.y)}
          onLayout={({ bounds }) => (room = across ? bounds.size.width : bounds.size.height)}
          style={{ flex: 1, marginLeft: across ? 16 : 0, marginBottom: across ? 16 : 0 }}
        >
          {(row, i) => (
            // 列表会拿旧的一行装新的条目，所以换了条目就重画
            <Each of={[row()]} key={props.id}>
              {(item) =>
                shape === "caret"
                  ? <Row item={item()} on={isOn(item())} n={i()} press={() => press(item())} />
                  : <Card item={item()} on={isOn(item())} n={i()} press={() => press(item())} across={across} />
              }
            </Each>
          )}
        </List>
      </If>
      <If when={shape === "caret" && props.pins && !narrowed(props.scope).length}>
        <View
          role="button"
          accessibilityLabel={say(`置顶 ${props.pins} 条`, `${props.pins} pinned`)}
          onPress={() => props.choose({ kind: "pinned" })}
          style={{ height: 42, marginHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: 1, borderColor: colors().selected }}
        >
          <Glyph src={pinIcon} size={17} />
          <Text style={{ flex: 1, fontSize: 14, color: colors().text }}>{say("置顶", "Pinned")}</Text>
          <Small>{say(`${props.pins} 条`, `${props.pins}`)}</Small>
          <Glyph src={rightIcon} size={14} />
        </View>
      </If>
    </Floating>
  );
}

const Glyph = (props: { src: typeof pinIcon; size: number }) => <Image src={props.src} style={{ width: props.size, height: props.size, tintColor: colors().sub }} />;
const Small = (props: { children: string; color?: string }) => <Text style={{ numberOfLines: 1, fontSize: 12, color: props.color ?? colors().sub }}>{props.children}</Text>;

/** 分组、来源、时间，各一层子菜单。 */
function placesMenu({ scope, choose, sources, groups }: ScopeProps): MenuItem[] {
  const pick = <K extends "group" | "source" | "when">(label: string, key: K, any: string, options: { value: NonNullable<Scope[K]>; title: string }[]): MenuItem[] => options.length ? [{
    label, submenu: [
      { label: any, checked: scope[key] === undefined, onSelect: () => choose({ ...scope, [key]: undefined }) },
      ...options.map(({ value, title }) => ({ label: title, checked: scope[key] === value, onSelect: () => choose({ ...scope, [key]: value }) })),
    ],
  }] : [];
  return [
    ...pick(say("分组", "Group"), "group", say("所有分组", "All groups"), groups.map((one) => ({ value: one.id, title: one.name }))),
    ...pick(say("来源", "Copied from"), "source", say("所有应用", "All apps"), sources.map((one) => ({ value: one.source, title: one.name || say("未知", "Unknown") }))),
    ...pick(say("时间", "When"), "when", say("不限时间", "Any time"), WHENS.map((value) => ({ value, title: WHEN_NAMES[value]() }))),
  ];
}
/** 分组、来源、时间里现在筛着的，写它的名字；几样一起就写几样。 */
function placeName({ scope, sources, groups }: ScopeProps): string {
  const names = [groups.find((one) => one.id === scope.group)?.name, sources.find((one) => one.source === scope.source)?.name, scope.when && WHEN_NAMES[scope.when]()].filter(Boolean);
  return names.length > 1 ? say(`${names.length} 个筛选条件`, `${names.length} filters`) : (names[0] ?? "");
}

/** 只看哪些，用系统菜单选。 */
function Kinds(props: ScopeProps) {
  const name = () => [props.scope.kind === "all" && placeName(props) ? "" : KIND_NAMES[props.scope.kind](), placeName(props)].filter(Boolean).join(say("，", ", "));
  return (
    <View
      role="button"
      accessibilityLabel={say(`仅显示：${name()}`, `Showing: ${name()}`)}
      onPress={() => void Menu.popup([
        ...FILTERS.map((value) => ({ label: KIND_NAMES[value](), checked: value === props.scope.kind, onSelect: () => props.choose(value === "all" ? { kind: "all" } : { ...props.scope, kind: value }) })),
        { type: "separator" }, ...placesMenu(props),
      ])}
      style={{ height: 28, maxWidth: 104, paddingHorizontal: 8, borderRadius: 8, flexDirection: "row", alignItems: "center", gap: 3 }}
    >
      <Text style={{ flexShrink: 1, numberOfLines: 1, fontSize: 13, color: colors().sub }}>{name()}</Text>
      <Glyph src={downIcon} size={13} />
    </View>
  );
}

function Chips(props: ScopeProps) {
  const chip = (on: boolean) => ({ height: 28, borderRadius: 14, flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: on ? accent() : colors().selected }) as const;
  return (
    <View role="group" accessibilityLabel={say("筛选", "Filter")} style={{ flexDirection: "row", gap: 6 }}>
      <Each of={FILTERS.slice(1)}>
        {(value) => {
          const on = () => props.scope.kind === value();
          return (
            <View
              role="button"
              accessibilityState={{ selected: on() }}
              onPress={() => props.choose({ ...props.scope, kind: on() ? "all" : value() })}
              style={{ ...chip(on()), paddingHorizontal: 12 }}
            >
              <Text style={{ fontSize: 13, color: on() ? "#FFFFFF" : colors().text }}>{KIND_NAMES[value()]()}</Text>
            </View>
          );
        }}
      </Each>
      <View role="button" accessibilityLabel={say("分组、来源和时间", "Group, app and date")} accessibilityState={{ selected: placeName(props) !== "" }} onPress={() => void Menu.popup(placesMenu(props))} style={{ ...chip(placeName(props) !== ""), maxWidth: 110, paddingHorizontal: 8 }}>
        <If when={placeName(props)}>{(name) => <Text style={{ flexShrink: 1, numberOfLines: 1, fontSize: 13, color: "#FFFFFF" }}>{name()}</Text>}</If>
        <Image src={downIcon} style={{ width: 13, height: 13, tintColor: placeName(props) ? "#FFFFFF" : colors().sub }} />
      </View>
    </View>
  );
}

interface OneProps {
  item: Item;
  on: boolean;
  n: number;
  press: () => void;
}
const digit = (n: number) => (n < 9 ? words(`⌘${n + 1}`) : "");

function Row(props: OneProps) {
  const item = () => props.item;
  const { kind } = props.item; // 内容相同编号才相同，所以种类不会变
  const sub = () => (props.on ? "#FFFFFFE0" : colors().sub);
  return (
    <View
      role="option"
      accessibilityLabel={titleOf(item())}
      accessibilityState={{ selected: props.on }}
      onPress={props.press}
      style={{
        height: lengthOf("caret", item()), marginHorizontal: 6, paddingHorizontal: 10, borderRadius: 8, flexDirection: "row", alignItems: "center", gap: 10,
        backgroundColor: props.on ? accent() : "transparent",
      }}
    >
      {kind === "image" ? <Picture item={item()} width={92} height={54} radius={6} />
        : kind === "color" ? <View style={{ width: 20, height: 20, borderRadius: 6, borderWidth: 1, borderColor: colors().selected, backgroundColor: item().text.trim() }} />
        : kind === "file" ? <FileFace item={item()} size={24} color={sub()} />
        : <KindIcon kind={kind} color={sub()} />}
      <Text style={{ numberOfLines: 1, flex: 1, fontSize: kind === "image" ? 13 : 14, color: props.on ? "#FFFFFF" : colors().text }}>{titleOf(item())}</Text>
      <Small color={sub()}>{digit(props.n)}</Small>
    </View>
  );
}

function Card(props: OneProps & { across: boolean }) {
  const item = () => props.item;
  const { across, item: { kind } } = props;
  const [width, height] = across ? [CARD_WIDTH, 134] : [288, BODY[kind]];
  return (
    <View
      role="option"
      accessibilityLabel={titleOf(item())}
      accessibilityState={{ selected: props.on }}
      onPress={props.press}
      style={{
        width, height: height + FOOT, marginRight: across ? 12 : 0, marginLeft: across ? 0 : 16, marginBottom: across ? 0 : 10,
        borderRadius: 12, overflow: "hidden", backgroundColor: colors().land,
      }}
    >
      <View style={{ height, overflow: "hidden" }}>
        {kind === "image" ? <Picture item={item()} width={width} height={height} radius={0} />
          : kind === "color" ? <Swatch text={item().text.trim()} height={height} />
          : (
            <View style={{ flex: 1, paddingHorizontal: 12, paddingVertical: 10, flexDirection: "row", gap: 8 }}>
              {kind === "text" ? null : kind === "file" ? <FileFace item={item()} size={across ? 40 : 22} /> : <KindIcon kind={kind} />}
              <Text style={{ flex: 1, numberOfLines: across ? 5 : kind === "text" ? 2 : 1, fontSize: 14, lineHeight: 21, color: colors().text }}>{titleOf(item())}</Text>
            </View>
          )}
      </View>
      <View style={{ height: FOOT, paddingHorizontal: 12, gap: 8, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: colors().selected }}>
        <View style={{ flex: 1 }}><Small>{[item().sourceName, ago(item().at)].filter(Boolean).join(say("，", ", "))}</Small></View>
        <If when={item().pinned}><Glyph src={pinIcon} size={13} /></If>
        <Small>{digit(props.n)}</Small>
      </View>
      {/* 描边画在里面，不会被列表的边切掉 */}
      <If when={props.on}><View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, borderRadius: 12, borderWidth: 3, borderColor: accent(), pointerEvents: "none" }} /></If>
    </View>
  );
}

/** 一块颜色，上面写它的值；垫一块底，什么颜色上都看得清。 */
const Swatch = (props: { text: string; height: number }) => (
  <View style={{ height: props.height, alignItems: "center", justifyContent: "center", backgroundColor: props.text }}>
    <Text style={{ numberOfLines: 1, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 7, overflow: "hidden", fontSize: 13, color: colors().text, backgroundColor: colors().panel }}>{props.text}</Text>
  </View>
);

function Picture(props: { item: Item; width: number; height: number; radius: number }) {
  // 屏幕一个点是两个像素
  const src = resource(() => thumbnail(props.item.id, Math.max(props.width, props.height) * 2));
  const size = { width: props.width, height: props.height, borderRadius: props.radius };
  return <If when={src()} else={<View style={{ ...size, backgroundColor: colors().shore }} />}>{(found) => <Image src={found()} style={{ ...size, objectFit: "cover" }} />}</If>;
}

/** 文件的小图，拿不到就画线条图标。 */
function FileFace(props: { item: Item; size: number; color?: string }) {
  const src = resource(() => thumbnail(props.item.id, props.size * 2).catch(() => null));
  return <If when={src()} else={<KindIcon kind="file" color={props.color} />}>{(found) => <Image src={found()} style={{ width: props.size, height: props.size, borderRadius: 4, objectFit: "contain" }} />}</If>;
}

const INSIDE = 296;
/** 选中的一条的大预览。 */
function Big(props: { item: Item }) {
  const { item } = props;
  const text = resource(() => (hasText(item) ? fullText(item.id) : ""));
  const picture = resource(() => (seen(item) ? clipboard.image(item.id, 1000).catch(() => null) : null));
  const files = resource(() => (item.kind === "file" ? clipboard.files(item.id) : []));
  const tall = Math.min(Math.max(item.width && item.height ? (INSIDE * item.height) / item.width : 185, 60), 210);
  const facts = () => [
    [say("来自", "From"), item.sourceName],
    [say("大小", "Size"), item.kind === "image" ? `${item.width} × ${item.height}${say("，", ", ")}${bytes(item.size)}` : hasText(item) ? say(`${text()?.length ?? 0} 个字符`, `${text()?.length ?? 0} characters`) : bytes(item.size)],
    [say("时间", "Copied"), ago(item.at)],
    ...(hasText(item) && isSecret(item.text) && !isOpen(item.id) ? [[say("疑似密钥", "Possible secret"), say("可在 ⌘K 中显示", "Show it from ⌘K")]] : []),
    ...(item.ocr ? [[say("图片文字", "Text in image"), say("可搜索，按 ⌘T 复制", "Searchable. Press ⌘T to copy")]] : []),
  ].filter(([, value]) => value) as [string, string][];
  return (
    <View>
      {item.kind === "image" ? (
        <If when={picture()} else={<View style={{ height: tall, borderRadius: 10, backgroundColor: colors().shore }} />}>
          {(src) => <Image src={src()} style={{ width: INSIDE, height: tall, borderRadius: 10, objectFit: "contain" }} />}
        </If>
      ) : item.kind === "color" ? (
        <View style={{ borderRadius: 10, overflow: "hidden" }}><Swatch text={item.text.trim()} height={120} /></View>
      ) : (
        <Scroll style={{ maxHeight: 230 }}>
          <If when={picture()}>{(src) => <Image src={src()} style={{ width: INSIDE, height: 130, marginBottom: 8, objectFit: "scale-down" }} />}</If>
          <If when={item.kind === "file"} else={<Text style={{ paddingHorizontal: 4, fontSize: 13, lineHeight: 20, color: colors().text }}>{shown(item.id, (text() ?? "").slice(0, 5000))}</Text>}>
            <Each of={files() ?? []} key={(file) => file.path}>
              {(file) => (
                <View style={{ paddingHorizontal: 4, paddingVertical: 4 }}>
                  <Text style={{ fontSize: 13, color: colors().text }}>{file().path}</Text>
                  <If when={!file().exists}><Small>{say("原文件已不存在", "The file is gone")}</Small></If>
                </View>
              )}
            </Each>
          </If>
        </Scroll>
      )}
      <View style={{ paddingTop: 10, paddingHorizontal: 4 }}>
        <Each of={facts()} key={([name]) => name}>
          {(fact) => (
            <View style={{ height: 22, flexDirection: "row", alignItems: "center", gap: 12 }}>
              <Text style={{ flex: 1, fontSize: 13, color: colors().sub }}>{fact()[0]}</Text>
              <Text style={{ numberOfLines: 1, maxWidth: 210, fontSize: 13, color: colors().text }}>{fact()[1]}</Text>
            </View>
          )}
        </Each>
      </View>
      <View style={{ marginTop: 10, paddingTop: 9, paddingHorizontal: 4, borderTopWidth: 1, borderColor: colors().selected, flexDirection: "row", justifyContent: "space-between" }}>
        <Small>{say("回车 粘贴", "↩ Paste")}</Small>
        <Small>{say("⌘回车 仅复制", "⌘↩ Copy only")}</Small>
        <Small>{say("⌘K 更多", "⌘K More")}</Small>
      </View>
    </View>
  );
}
