// 点菜单栏图标弹出来的小面板：搜索、正在忙的事、常用命令、主界面。没有默认选中的，按了方向键才有。
import { type Bounds, cleanup, keymap, signal, Text, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { type Direction, step, type Stop } from "../home";
import { updates } from "../market";
import { type Activity, pausedIds, working } from "../runner";
import { shortcut } from "../settings";
import { cardColors, glass } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import type { Row } from "../search";
import { commands, quickCommands, rowOf, toolOf } from "../tools";
import { pref } from "../prefs";
import type { Page } from "./Main";
import { accent, Keys, onAccent, Symbol } from "./parts";
import { Texture } from "./Texture";
import { displayAt } from "./place";
import { SYMBOLS } from "./pages";
import { Badge, RowIcon } from "./RowIcon";

export interface MenuBarProps {
  search: () => void;
  run: (command: string, input?: { text?: string; id?: string }) => void;
  main: (page: Page, tool?: string) => void;
  quit: () => void;
}

const WIDTH = 328;
const COLUMNS = 4;
const TILE = 76;
const ROW = 32;
const GAP = 6;

let menuWindow: WindowRef | undefined;
/** 点图标会先让面板失去焦点关掉，紧跟着的那次点击不能又把它打开。 */
let closedAt = 0;
const AGAIN_MS = 250;

export function closeMenuBar(): void {
  menuWindow?.close();
}

export function toggleMenuBar(icon: Bounds, props: MenuBarProps): void {
  if (menuWindow?.state()) return closeMenuBar();
  if (Date.now() - closedAt < AGAIN_MS) return;
  const middle = { x: icon.origin.x + icon.size.width / 2, y: icon.origin.y + icon.size.height / 2 };
  const display = displayAt(middle);
  if (!display) return;
  const { origin, size } = display.visibleBounds;
  const x = Math.min(Math.max(middle.x - WIDTH / 2, origin.x + 8), origin.x + size.width - WIDTH - 8);
  // Windows 的图标在屏幕下方，面板往上开
  const up = middle.y > display.bounds.origin.y + display.bounds.size.height / 2;
  const y = (height: number) => (up ? icon.origin.y - height - GAP : icon.origin.y + icon.size.height + GAP);
  const opened = Window.open(
    () => <MenuBar {...props} close={closeMenuBar} onHeight={(height) => up && opened.setBounds({ origin: { x, y: y(height) } })} />,
    {
      id: "menubar", kind: "popup", transparent: true, resizable: false, closeOnBlur: true, closeOnEscape: true, sizeToContent: "height",
      defaultSize: { width: WIDTH, height: 360 }, defaultPosition: { x, y: y(360) },
    },
  );
  menuWindow = opened;
  opened.on("close", () => (closedAt = Date.now()));
  opened.focus();
}

const clock = (ms: number) => {
  const all = Math.max(0, Math.round(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(all / 3600);
  return `${hours ? `${hours}:` : ""}${hours ? two(Math.floor((all % 3600) / 60)) : Math.floor(all / 60)}:${two(all % 60)}`;
};
/** 一件事还剩多久、过了多久，或者它自己说的。 */
export const timeOf = (one: Activity, now: number) => (one.until ? clock(one.until - now) : one.since ? clock(now - one.since) : (one.note ?? ""));

/** 正在忙的一件事。菜单栏和主界面都用。 */
export function Busy(props: { one: Activity & { tool: string; name: string }; press: () => void }) {
  const now = signal(Date.now());
  const timer = setInterval(() => now.set(Date.now()), 1000);
  cleanup(() => clearInterval(timer));
  const tool = () => toolOf(props.one.tool);
  return (
    <View
      role="button"
      accessibilityLabel={`${props.one.title}，${timeOf(props.one, now())}`}
      onPress={props.press}
      hoverStyle={{ backgroundColor: cardColors().selected }}
      style={{ padding: 10, gap: 8, borderRadius: 12, backgroundColor: cardColors().water }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Badge size={26} color={tool() ?? "gray"} />
        <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, fontWeight: 500, color: cardColors().text }}>{props.one.title}</Text>
        <Text style={{ fontSize: 13, fontWeight: 500, fontVariant: ["tabular-nums"], color: props.one.waiting ? accent() : cardColors().sub }}>
          {props.one.waiting ? t("menubar.waiting") : timeOf(props.one, now())}
        </Text>
      </View>
      <If when={props.one.progress !== undefined}>
        <View style={{ height: 4, borderRadius: 2, backgroundColor: alpha(cardColors().text, 0.12) }}>
          <View style={{ height: 4, borderRadius: 2, width: `${Math.round(Math.min(1, Math.max(0, props.one.progress ?? 0)) * 100)}%`, backgroundColor: accent() }} />
        </View>
      </If>
    </View>
  );
}

/** 位置定好的几块，别的是下面一行一行的。 */
export const BLOCKS = ["search", "busy", "quick"];
/** 一行：Atlas 自己的几样，或者主界面的一页。 */
export function rowFor(id: string): { symbol: string; title: string; keys?: string; page?: Page } | undefined {
  if (id === "main") return { symbol: "macwindow", title: t("menubar.main"), page: "overview" };
  if (id === "settings") return { symbol: "gearshape", title: t("menubar.settings"), keys: "mod+,", page: "general" };
  if (id === "quit") return { symbol: "power", title: t("tray.quit"), keys: "mod+q" };
  return id in SYMBOLS ? { symbol: SYMBOLS[id as Page], title: t(`main.${id as Page}`), page: id as Page } : undefined;
}
export const shownRows = () => pref("barShows").filter((id) => !BLOCKS.includes(id) && rowFor(id));
/** 小窗里的常用命令：用户挑过就是他挑的，没挑过跟着首页。 */
export const quickRows = (): Row[] =>
  (pref("barQuick").length ? pref("barQuick") : quickCommands().slice(0, COLUMNS * 2).map((one) => one.id)).flatMap((id) => rowOf(id) ?? []);

export function MenuBar(props: MenuBarProps & { close: () => void; onHeight?: (height: number) => void }) {
  const c = cardColors;
  const has = (block: string) => pref("barShows").includes(block);
  const quick = () => (has("quick") ? quickRows() : []);
  /** 方向键选中的；没按过就没有。 */
  const chosen = signal<string | null>(null);
  const then = (work: () => void) => () => {
    props.close();
    work();
  };
  const rows = () => [
    ...shownRows().map((id) => {
      const row = rowFor(id)!;
      return { ...row, id, run: then(() => (row.page ? props.main(row.page) : props.quit())) };
    }),
  ];
  const stops = (): Stop[] => {
    const top = Math.ceil(quick().length / COLUMNS) * TILE;
    return [
      ...quick().map((command, i): Stop => ({ key: command.id, x: ((i % COLUMNS) + 0.5) * TILE, y: (Math.floor(i / COLUMNS) + 0.5) * TILE, below: true })),
      ...rows().map((row, i): Stop => ({ key: row.id, x: WIDTH / 2, y: top + (i + 0.5) * ROW, below: true })),
    ];
  };
  const press = (id: string) => (rows().find((row) => row.id === id)?.run ?? then(() => props.run(id)))();
  const always = { when: "always", scope: "window" } as const;
  for (const to of ["up", "down", "left", "right"] as Direction[]) keymap.bind(to, () => chosen.set(step(stops(), chosen(), to)), always);
  keymap.bind("enter", () => void (chosen() && press(chosen()!)), always);
  keymap.bind("mod+,", then(() => props.main("general")), always); // ⌘Q 系统自己会处理
  keymap.bind("mod+w", then(() => {}), always);
  return (
    <View role="menu" accessibilityLabel="Atlas" onLayout={({ bounds }) => props.onHeight?.(bounds.size.height)} style={{ width: WIDTH, padding: 12, gap: 10, ...glass(), borderRadius: 18 }}>
      <Texture />
      <If when={has("search")}>
      <View
        role="button"
        accessibilityLabel={t("search.hint")}
        onPress={then(props.search)}
        hoverStyle={{ backgroundColor: c().selected }}
        style={{ height: 38, paddingHorizontal: 12, gap: 8, borderRadius: 12, flexDirection: "row", alignItems: "center", backgroundColor: c().water }}
      >
        <Symbol name="magnifyingglass" size={13} color={c().sub} />
        <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: c().sub }}>{t("menubar.search")}</Text>
        <Keys keys={shortcut()} colors={c()} />
      </View>
      </If>
      <If when={has("busy") && working().length}>
        <View style={{ gap: 6 }}>
          <Each of={working().slice(0, 4)} key={(one) => `${one.tool} ${one.id}`}>
            {(one) => <Busy one={one()} press={then(() => (one().command ? props.run(`${one().tool}/${one().command}`, one().input) : props.main("tools", one().tool)))} />}
          </Each>
        </View>
      </If>
      <Each of={pausedIds()} key={(id) => id}>
        {(id) => (
          <View
            role="button"
            onPress={then(() => props.main("tools", id()))}
            hoverStyle={{ backgroundColor: c().selected }}
            style={{ height: 38, paddingHorizontal: 12, gap: 8, borderRadius: 12, flexDirection: "row", alignItems: "center", backgroundColor: c().water }}
          >
            <Symbol name="pause.circle.fill" size={14} color={c().sub} />
            <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: c().text }}>{t("menubar.paused", { name: toolOf(id())?.name ?? id() })}</Text>
          </View>
        )}
      </Each>
      <If when={has("quick")}>
      <If when={quick().length} else={
        <View style={{ paddingVertical: 14, gap: 4, alignItems: "center" }}>
          <Text style={{ fontSize: 13, fontWeight: 600, color: c().text }}>{t("empty.title")}</Text>
          <Text style={{ fontSize: 12, textAlign: "center", color: c().sub }}>{t("menubar.empty")}</Text>
        </View>
      }>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
          <Each of={quick()} key={(command) => command.id}>
            {(command) => (
              <View
                role="menuitem"
                accessibilityLabel={command().title}
                accessibilityState={{ selected: chosen() === command().id }}
                onPress={() => press(command().id)}
                hoverStyle={{ backgroundColor: c().selected }}
                activeStyle={{ opacity: 0.6 }}
                style={{ width: TILE, height: TILE, paddingTop: 9, gap: 6, borderRadius: 12, alignItems: "center", backgroundColor: chosen() === command().id ? c().selected : "transparent" }}
              >
                <If when={commands().get(command().id)} else={<RowIcon row={command()} size={36} />}>{(own) => <Badge size={36} color={own().tool} icon={own().icon} />}</If>
                <Text style={{ maxWidth: TILE - 6, fontSize: 11, numberOfLines: 1, color: c().text }}>{command().title}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      </If>
      <If when={rows().length && BLOCKS.some(has)}><View style={{ height: 1, marginHorizontal: 8, backgroundColor: alpha(c().text, 0.1) }} /></If>
      <View style={{ marginTop: -4 }}>
        <Each of={rows()} key={(row) => row.id}>
          {(row) => (
            <View
              role="menuitem"
              accessibilityState={{ selected: chosen() === row().id }}
              onPress={row().run}
              hoverStyle={{ backgroundColor: c().selected }}
              style={{ height: ROW, paddingHorizontal: 10, gap: 10, borderRadius: 9, flexDirection: "row", alignItems: "center", backgroundColor: chosen() === row().id ? c().selected : "transparent" }}
            >
              <View style={{ width: 18, alignItems: "center" }}><Symbol name={row().symbol} size={13} color={c().sub} /></View>
              <Text style={{ flex: 1, fontSize: 13, color: c().text }}>{row().title}</Text>
              <If when={row().id === "store" && updates().length}>
                <View style={{ height: 18, minWidth: 18, paddingHorizontal: 6, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: accent() }}>
                  <Text accessibilityLabel={t("market.count", { count: updates().length })} style={{ fontSize: 11, fontWeight: 600, color: onAccent() }}>{String(updates().length)}</Text>
                </View>
              </If>
              <If when={row().keys}>{(keys) => <Text style={{ fontSize: 12, color: c().sub }}>{keymap.label(keys())}</Text>}</If>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}
