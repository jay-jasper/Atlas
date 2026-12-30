// 首页：上面是卡片，下面是命令。卡片里能直接做事，不用先打开工具。编辑时能换位置、改大小、拿下来。
import { effect, Image, type JSX, keymap, Scroll, type ScrollRef, Text, View } from "nsh";
import { t } from "../text";
import { arrange, type Box, type CardShape, dropAt, keyOf, LOOK, SIZE, STYLES } from "../home";
import { brokenReason, contentOf, type WidgetRow } from "../runner";
import { colors } from "../state";
import { alpha } from "../theme";
import { chooseStyle, commands, hasCard, hideCard, homeCards, homeIcons, homeStyle, isHidden, moveCard, moveIcon, resetHome, rowOf, showCard, type Tool, toggleOnHome, toolOf, tools, widenCard } from "../tools";
import { Landing } from "./Preview";
import { chainOf } from "../chains";
import { thingOf } from "../things";
import { Badge, RowIcon } from "./RowIcon";
import { plain, setPlain } from "../launcher";
import { Button, Symbol, Toggle } from "./parts";

export interface HomeProps {
  /** 方向键选中了哪一处；`null` 是没有。 */
  selected: string | null;
  /** 用户正在用的应用，窗口的卡片要写会移动谁。 */
  front: string | null;
  /** 正在编辑首页，点了不会执行。 */
  editing: boolean;
  /** 做选中那一处的事，编号见 `home.ts` 的 `keyOf`。 */
  act: (key: string) => void;
  /** 看一个工具的全部。 */
  open: (tool: Tool) => void;
}

const MAX_HEIGHT = 496;

/** 现在显示的卡片，和里面能选中的。 */
export const cardShapes = (): CardShape[] => homeCards().map(({ tool, wide }) => ({ tool: tool.id, wide, list: !Array.isArray(tool.widget), items: itemsOf(tool) }));
export const itemsOf = ({ id, widget }: Tool): string[] =>
  Array.isArray(widget) ? widget.filter((c) => commands().has(c)) : isHidden(id) ? [] : (contentOf(id)?.rows ?? []).map((row) => row.id);

export function Home(props: HomeProps) {
  let scroller: ScrollRef | undefined;
  let scrolled = 0;
  const cards = () => arrange(cardShapes());
  const look = () => LOOK[homeStyle()];
  const total = () => cards().height + Math.ceil((homeIcons().length + 1) / look().columns) * look().height;
  effect(() => {
    const { selected } = props;
    const at = selected === keyOf.all ? homeIcons().length : homeIcons().findIndex((id) => keyOf.icon(id) === selected);
    if (!selected || total() <= MAX_HEIGHT) return;
    // 选中的在卡片里就回到最上面
    const top = at < 0 ? 0 : cards().height + Math.floor(at / look().columns) * look().height;
    const to = top < scrolled ? top : Math.max(scrolled, top + look().height - MAX_HEIGHT);
    if (to !== scrolled) scroller?.scrollTo({ y: (scrolled = to), animated: false });
  });
  return (
    <View accessibilityLabel={t("home.label")} style={{ paddingHorizontal: 14, paddingBottom: 10 }}>
      <If when={props.editing}><EditBar /></If>
      <Scroll ref={scroller} onScroll={({ offset }) => (scrolled = offset.y)} style={{ height: Math.min(total(), MAX_HEIGHT) }}>
        <View style={{ height: cards().height }}>
          <Each of={cards().boxes} key={(box) => box.tool}>
            {(box) => <If when={toolOf(box().tool)}>{(tool) => <Card {...props} tool={tool()} box={box()} dropped={(by) => moveCard(box().tool, dropAt(cards().boxes, box().tool, by))} />}</If>}
          </Each>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
          <Each of={homeIcons()} key={(id) => id}>
            {(id, i) => <Icon id={id()} at={i()} selected={props.selected === keyOf.icon(id())} editing={props.editing} act={props.act} />}
          </Each>
          <Tile label={t("home.all")} selected={props.selected === keyOf.all} press={() => props.act(keyOf.all)}><Badge size={look().badge} color="gray" all /></Tile>
        </View>
      </Scroll>
    </View>
  );
}

/** 编辑时最上面的一条：换风格，加卡片，恢复。 */
function EditBar() {
  const more = () => tools().filter((tool) => tool.enabled && tool.widget && !hasCard(tool.id));
  return (
    <View style={{ gap: 8, paddingBottom: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <View role="radiogroup" accessibilityLabel={t("home.style")} style={{ flexDirection: "row", padding: 2, borderRadius: 9, backgroundColor: alpha(colors().text, 0.08) }}>
          <Each of={STYLES}>
            {(style) => (
              <View
                role="radio"
                accessibilityState={{ checked: homeStyle() === style() }}
                onPress={() => chooseStyle(style())}
                style={{ height: 28, minWidth: 72, paddingHorizontal: 12, borderRadius: 7, alignItems: "center", justifyContent: "center", backgroundColor: homeStyle() === style() ? colors().selected : "transparent" }}
              >
                <Text style={{ fontSize: 13, color: colors().text }}>{t(`home.style.${style()}`)}</Text>
              </View>
            )}
          </Each>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text style={{ fontSize: 13, color: colors().text }}>{t("launcher.always")}</Text>
          <Toggle label={t("launcher.always")} on={!plain()} onChange={(on) => setPlain(!on)} />
          <Button colors={colors()} title={t("home.reset")} onPress={resetHome} />
        </View>
      </View>
      <If when={more().length}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Each of={more()} key={(tool) => tool.id}>
          {(tool) => <Button colors={colors()} title={t("home.addCard", { name: tool().name })} onPress={() => showCard(tool().id, true)} />}
        </Each>
      </View>
      </If>
    </View>
  );
}

function Icon(props: { id: string; at: number; selected: boolean; editing: boolean; act: (key: string) => void }) {
  const command = () => commands().get(props.id);
  const off = () => command()?.tool.enabled === false;
  const name = () => rowOf(props.id)?.title ?? "";
  const keys = () => command()?.hotkey ?? thingOf(props.id)?.hotkey ?? chainOf(props.id)?.hotkey;
  return (
    <Tile
      label={name()}
      name={off() ? `${name()}，${t("tool.off")}` : undefined}
      keys={keys() ? keymap.label(keys()!) : ""}
      selected={props.selected}
      press={() => props.act(keyOf.icon(props.id))}
      remove={props.editing ? () => toggleOnHome(props.id) : undefined}
      dropped={(x, y) => {
        const { columns, height } = LOOK[homeStyle()];
        const by = (columns > 1 ? Math.round(x / (SIZE.width / columns)) : 0) + Math.round(y / height) * columns;
        if (by) moveIcon(props.id, props.at + by);
      }}
    >
      <If when={command()} else={<If when={rowOf(props.id)}>{(row) => <RowIcon row={row()} size={LOOK[homeStyle()].badge} />}</If>}>{(c) => <Badge size={LOOK[homeStyle()].badge} color={c().tool} icon={c().icon} off={off()} />}</If>
    </Tile>
  );
}

function Tile(props: { label: string; name?: string; keys?: string; selected: boolean; press: () => void; remove?: () => void; children?: JSX.Element; dropped?: (x: number, y: number) => void }) {
  const list = () => homeStyle() === "list";
  const width = () => SIZE.width / LOOK[homeStyle()].columns;
  return (
    <View style={{ width: width(), height: LOOK[homeStyle()].height, flexDirection: "row", alignItems: "center" }}>
      <View
        role="button"
        accessibilityLabel={props.name ?? props.label}
        accessibilityState={{ selected: props.selected }}
        onPress={props.press}
        onPanEnd={({ translation }) => props.dropped?.(translation.x, translation.y)}
        style={{
          flex: 1, height: LOOK[homeStyle()].height, alignItems: "center", backgroundColor: props.selected ? colors().selected : "transparent",
          ...(list() ? { flexDirection: "row", paddingLeft: props.remove ? 36 : 8, paddingRight: 8, gap: 12, borderRadius: 10 } : { paddingTop: 10, gap: 6, borderRadius: 12 }),
        }}
      >
        {props.children}
        <Text style={{ color: colors().text, numberOfLines: 1, ...(list() ? { flex: 1, fontSize: 14 } : { fontSize: 12, maxWidth: width() - 8 }) }}>{props.label}</Text>
        <If when={list()}><Text style={{ fontSize: 12, color: colors().sub }}>{props.keys ?? ""}</Text></If>
      </View>
      <If when={props.remove}>
        {(remove) => (
          <View style={{ position: "absolute", ...(list() ? { left: 4, top: 6 } : { left: width() / 2 - LOOK[homeStyle()].badge / 2 - 14, top: -4 }) }}>
            <Minus label={t("home.remove", { name: props.label })} press={remove()} />
          </View>
        )}
      </If>
    </View>
  );
}

/** 拿下来的减号。看着小，能点的地方有 28。 */
function Minus(props: { label: string; press: () => void }) {
  return (
    <Small label={props.label} press={props.press}>
      <View style={{ width: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: "#6E6E73" }}>
        <View style={{ width: 9, height: 2, borderRadius: 1, backgroundColor: "#FFFFFF" }} />
      </View>
    </Small>
  );
}

/** `bare`：外面已经有底了，桌面上的那张用。 */
export function Card(props: HomeProps & { tool: Tool; box: Box; bare?: boolean; dropped: (by: { x: number; y: number }) => void }) {
  const id = () => props.tool.id;
  const content = () => contentOf(id());
  const hidden = () => isHidden(id());
  const list = () => props.tool.widget === "list";
  const ids = () => itemsOf(props.tool);
  /** 都是移动窗口的，写清楚会移动谁。 */
  const moves = () => !list() && ids().length > 0 && ids().every((c) => commands().get(c)?.preview);
  const note = () => (props.editing ? "" : list() ? content()?.note : moves() && props.front ? t("home.moves", { app: props.front }) : null) ?? "";
  const says = () =>
    brokenReason(id()) ? t("tool.silent", { tool: props.tool.name }) : hidden() ? t("home.hidden") : content()?.rows.length ? null : (content()?.empty ?? t("home.nothing"));
  const wide = () => homeCards().find((card) => card.tool.id === id())?.wide === true;
  return (
    <View
      role="group"
      accessibilityLabel={props.tool.name}
      onPanEnd={({ translation }) => props.editing && props.dropped(translation)}
      style={{ position: "absolute", left: props.box.x, top: props.box.y, width: props.box.width, height: props.box.height, borderRadius: 16, backgroundColor: props.bare ? "transparent" : colors().land }}
    >
      <View style={{ height: SIZE.head, paddingLeft: props.editing ? 4 : 16, paddingRight: 8, flexDirection: "row", alignItems: "center", gap: 4 }}>
        <If when={props.editing}><Minus label={t("home.removeCard", { name: props.tool.name })} press={() => showCard(id(), false)} /></If>
        <Text role="header" style={{ fontSize: 12, fontWeight: 600, color: colors().text, numberOfLines: 1 }}>{props.tool.name}</Text>
        <Text style={{ flex: 1, paddingHorizontal: 4, fontSize: 12, textAlign: "right", color: colors().sub, numberOfLines: 1 }}>{note()}</Text>
        <If when={!props.editing} else={<Button colors={colors()} title={t(wide() ? "home.narrow" : "home.widen")} label={`${t(wide() ? "home.narrow" : "home.widen")}，${props.tool.name}`} onPress={() => widenCard(id())} />}>
          <If when={list()}>
            <Small label={t(hidden() ? "home.show" : "home.hide", { name: props.tool.name })} press={() => hideCard(id())}>
              <Symbol name={hidden() ? "eye.slash" : "eye"} size={12} color={colors().sub} />
            </Small>
          </If>
          <Small label={t("home.more", { name: props.tool.name })} press={() => props.open(props.tool)}>
            <Symbol name="chevron.right" size={11} color={colors().sub} />
          </Small>
        </If>
      </View>
      <View style={{ opacity: props.editing ? 0.5 : 1 }}>
      <If when={list()} else={<Commands {...props} ids={ids()} />}>
        <View style={{ height: SIZE.rows * SIZE.row, paddingHorizontal: 8 }}>
          <If when={says() === null} else={
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 }}>
              <Text style={{ fontSize: 13, lineHeight: 19, textAlign: "center", color: colors().sub }}>{says() ?? ""}</Text>
            </View>
          }>
            <Each of={content()?.rows ?? []} key={(row) => row.id}>
              {(row) => <Row row={row()} selected={props.selected === keyOf.row(id(), row().id)} press={() => props.act(keyOf.row(id(), row().id))} />}
            </Each>
          </If>
        </View>
      </If>
      </View>
    </View>
  );
}

function Small(props: { label: string; press: () => void; children?: JSX.Element }) {
  return (
    <View role="button" accessibilityLabel={props.label} onPress={props.press} style={{ width: 28, height: 28, borderRadius: 8, alignItems: "center", justifyContent: "center" }}>
      {props.children}
    </View>
  );
}

function Row(props: { row: WidgetRow; selected: boolean; press: () => void }) {
  const { row } = props;
  return (
    <View
      role="button"
      accessibilityLabel={row.title}
      accessibilityState={{ selected: props.selected }}
      onPress={props.press}
      style={{
        height: SIZE.row, paddingHorizontal: 8, gap: 10, borderRadius: 9, flexDirection: "row", alignItems: "center",
        backgroundColor: props.selected ? colors().selected : "transparent",
      }}
    >
      <If when={row.image || row.icon} else={
        <If when={row.color}>
          {(color) => <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 1, borderColor: alpha(colors().text, 0.15), backgroundColor: color() }} />}
        </If>
      }>
        <Image
          src={row.image ?? row.icon ?? ""}
          style={row.image ? { width: 22, height: 22, borderRadius: 5, objectFit: "cover" } : { width: 18, height: 18, marginHorizontal: 2, tintColor: colors().sub }}
        />
      </If>
      <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, color: colors().text }}>{row.title}</Text>
      <Text style={{ numberOfLines: 1, fontSize: 12, color: colors().sub }}>{row.note ?? ""}</Text>
    </View>
  );
}

/** 几条命令：移动窗口的画出会落在哪，其他的画图标。 */
function Commands(props: HomeProps & { tool: Tool; box: Box; ids: string[] }) {
  const width = () => props.box.width / props.box.across;
  const key = (id: string) => keyOf.command(props.tool.id, id);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
      <Each of={props.ids} key={(id) => id}>
        {(id) => (
          <If when={commands().get(id())}>
            {(command) => (
              <View
                role="button"
                accessibilityLabel={command().title}
                accessibilityState={{ selected: props.selected === key(id()) }}
                onPress={() => props.act(key(id()))}
                style={{
                  width: width(), height: SIZE.thumb, alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 12,
                  backgroundColor: props.selected === key(id()) ? colors().selected : "transparent",
                }}
              >
                <If when={command().preview} else={<Badge size={42} color={command().tool} icon={command().icon} />}>
                  {(preview) => <Landing frame={preview().frame} width={76} height={50} radius={8} inset={4} />}
                </If>
                <Text style={{ fontSize: 12, color: colors().text, numberOfLines: 1, maxWidth: width() - 6 }}>{command().title}</Text>
              </View>
            )}
          </If>
        )}
      </Each>
    </View>
  );
}
