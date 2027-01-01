// 主界面：概览、工具、市场和全部设置，都在一个窗口里。
import { cleanup, computed, effect, type InputRef, type JSX, keymap, type MouseEvent, platform, reduceMotion, Scroll, signal, Text, untracked, View } from "nsh";
import { Shell } from "atlas-native";
import { Input, TitleBar } from "nsh/base";
import { currentWindow, Window, type WindowRef } from "nsh/desktop";
import { alsoOf, FINDABLE, type Page, PAGE_IDS, seek } from "../find";
import { hotkeyTroubles } from "../hotkeys";
import { checkMarket, loadBundled, marketTime, updates } from "../market";
import { onDock } from "../dock";
import { loadLoginItem } from "../settings";
import { isPlain, pageColors, skin } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import { commands, tools } from "../tools";
import { Library, pick } from "./Library";
import { Overview } from "./Overview";
import { accent, fieldStyle, Look, onAccent, Symbol } from "./parts";
import { Badge } from "./RowIcon";
import { About, Advanced, General, Permissions, Sync, Themes } from "./Settings";
import { AiPage } from "./AiPage";
import { Launcher, Widgets } from "./Launcher";
import { Backups } from "./Backups";
import { Bars } from "./Bars";
import { Chains } from "./Chains";
import { Keyboard } from "./KeyboardPage";
import { Notices } from "./Notices";
import { SYMBOLS } from "./pages";
import { opensAt } from "./place";
import { Shortcuts } from "./Shortcuts";
import { Store } from "./Store";
import { Texture } from "./Texture";

const SETTINGS = 3;

export const SIDEBAR = 224;
export const BAR = 56;
/** 红绿灯藏着时，搜索框和右边的标题对齐；鼠标到最上面这一条才放它们出来。 */
const TOP = 12;
const SLIDE = 260;

/**
 * 左上角的红绿灯平时藏着，鼠标到侧栏最上面才淡入，侧栏整块让下来；移开再收回去。
 * 藏着时只有最上面一条才算，平时点侧栏的东西它不会动。
 */
function useLights() {
  const win = currentWindow();
  const on = signal(platform.os !== "macos");
  let wait: ReturnType<typeof setTimeout> | undefined;
  const turn = (next: boolean, after: number) => {
    clearTimeout(wait);
    if (platform.os === "macos" && next !== on()) wait = setTimeout(() => on.set(next), after);
  };
  // 窗口还没出来时不能动它的按钮；全屏时系统自己管，要让它们看得见
  const lit = computed(() => {
    const now = win.state();
    return now && platform.os === "macos" ? on() || now.mode === "fullScreen" : null;
  });
  let first = true;
  effect(() => {
    const shown = lit();
    if (shown === null) return;
    Shell.trafficLights("Atlas", shown, first || untracked(reduceMotion) ? 0 : (shown ? SLIDE : SLIDE / 2) / 1000);
    first = false;
  });
  cleanup(() => clearTimeout(wait));
  return {
    on,
    enter: () => turn(true, 60),
    // 停在红绿灯上时，系统也会说鼠标离开了标题栏
    leave: ({ pagePosition: { x, y } }: MouseEvent) => !(on() && x > 0 && x < SIDEBAR && y > 0 && y < BAR) && turn(false, 250),
  };
}

export type { Page };

/** 走过的页，和现在在第几个。`offer` 是应用市场里点开的那个工具。 */
interface Stop { page: Page; offer?: string }
const trail = signal<{ all: Stop[]; at: number }>({ all: [{ page: "overview" }], at: 0 });
const page = () => trail().all[trail().at]!.page;
const offer = () => trail().all[trail().at]!.offer;
/** `key` 是要找的那一项，见 `find.ts`。 */
export const goPage = (next: Page, look?: string, key = "") => {
  seek(key);
  if (next !== page() || look !== offer()) trail.update(({ all, at }) => ({ all: [...all.slice(0, at + 1), { page: next, offer: look }].slice(-50), at: Math.min(at + 1, 49) }));
};
const canStep = (by: number) => trail().all[trail().at + by] !== undefined;
const stepPage = (by: number) => canStep(by) && trail.update(({ all, at }) => ({ all, at: at + by }));

let mainWindow: WindowRef | undefined;

export interface MainProps {
  run: (command: string, input?: { text?: string; id?: string }) => void;
  /** 打开搜索面板。 */
  search: () => void;
  /** 再看一遍新手教程。 */
  welcome: () => void;
}
let does: MainProps = { run: () => {}, search: () => {}, welcome: () => {} };
export const setUpMain = (props: MainProps) => void (does = props);

export function openMain(next: Page = "overview", tool?: string, key?: string): void {
  goPage(next, undefined, key);
  if (tool) pick(tool);
  void loadLoginItem();
  void loadBundled();
  if (next === "store" || !marketTime()) void checkMarket();
  if (mainWindow?.state()) return mainWindow.focus();
  onDock("atlas", true);
  mainWindow = Window.open(() => <Main {...does} />, {
    id: "atlas", title: "Atlas", defaultSize: { width: 1040, height: 700 }, minSize: { width: 860, height: 540 }, restoreBounds: true,
    defaultPosition: opensAt({ width: 1040, height: 700 }), // 红绿灯直径 14：左边和下面那列图标对齐，上下在顶栏正中
    titleBar: { style: "hidden", height: BAR, controlsOffset: { x: 19, y: (BAR - 14) / 2 } }, backdrop: "sidebar",
  });
  mainWindow.on("close", () => onDock("atlas", false));
  mainWindow.focus();
}

export function Main(props: MainProps) {
  const lights = useLights();
  const text = signal("");
  let field: InputRef | undefined;
  const always = { when: "always", scope: "window" } as const;
  keymap.bind("mod+[", () => stepPage(-1), always);
  keymap.bind("mod+]", () => stepPage(1), always);
  PAGE_IDS.slice(0, 9).forEach((id, i) => keymap.bind(`mod+${i + 1}`, () => goPage(id), always));
  keymap.bind("mod+,", () => goPage("general"), always);
  keymap.bind("mod+f", () => field?.focus(), always);

  const found = computed(() => {
    const wanted = text().trim().toLowerCase();
    if (!wanted) return [];
    const fits = (...words: string[]) => words.some((word) => word.toLowerCase().includes(wanted));
    // 名字对得上的在前；靠别的叫法找到的在后，整页的先于一项
    const [named, pages, items] = [[], [], []] as { title: string; page: Page; tool: null; key: string }[][];
    for (const id of PAGE_IDS) {
      const page = { title: t(`main.${id}`), page: id, tool: null, key: "" };
      const inside = FINDABLE[id].filter((key) => fits(t(key)));
      named!.push(...inside.map((key) => ({ ...page, title: t(key), key })));
      if (!inside.length && fits(page.title)) named!.push(page);
      else if (fits(...alsoOf(id))) pages!.push(page);
      items!.push(...FINDABLE[id].filter((key) => !inside.includes(key) && fits(...alsoOf(key))).map((key) => ({ ...page, title: t(key), key })));
    }
    const settings = [...named!, ...pages!, ...items!];
    const mine = tools().filter((tool) => fits(tool.name, tool.summary ?? "", ...tool.commands.map((c) => c.title)));
    return [...mine.map((tool) => ({ title: tool.name, page: "tools" as Page, tool, key: "" })), ...settings].slice(0, 30);
  });
  const go = (one: ReturnType<typeof found>[number] | undefined) => {
    if (!one) return;
    if (one.tool) pick(one.tool.id);
    goPage(one.page, undefined, one.key);
    text.set("");
  };
  /** 右上角的数字：有几个要处理。 */
  const count = (id: Page) => (id === "store" ? updates().length : id === "shortcuts" ? hotkeyTroubles() : 0);

  return (
    <Look.Provider value={pageColors}>
    <View style={{ flex: 1, flexDirection: "row" }}>
      <View style={{ width: SIDEBAR, overflow: "hidden", backgroundColor: isPlain() ? "transparent" : skin().fill }}>
        <Texture />
        <TitleBar testID="top" onMouseEnter={lights.enter} onMouseLeave={lights.leave} style={{ position: "absolute", top: 0, left: 0, right: 0, height: lights.on() ? BAR : TOP }} />
        <View testID="slide" style={{ flex: 1, marginTop: TOP, transform: [{ translateY: lights.on() ? BAR - TOP : 0 }], transitionProperty: "transform", transitionDuration: SLIDE, transitionTimingFunction: "cubic-bezier(0.25, 0.8, 0.3, 1)" }}>
          <View style={{ paddingHorizontal: 12, paddingBottom: 12 }}>
            <Input
              ref={(node) => (field = node)}
              autoCorrect={false}
              accessibilityLabel={t("main.search")}
              placeholder={t("main.search")}
              value={text()}
              onChange={({ value }) => text.set(value)}
              onSubmit={() => go(found()[0])}
              style={{ ...fieldStyle(pageColors()), height: 32, borderRadius: 16, paddingHorizontal: 14, borderWidth: 0, backgroundColor: pageColors().selected, placeholderColor: pageColors().sub }}
            />
          </View>
          <Scroll style={{ flex: 1 }}>
            <If when={text().trim()} else={
              <View role="tablist" style={{ paddingHorizontal: 12, paddingBottom: BAR, gap: 2 }}>
                <Each of={PAGE_IDS}>
                  {(id, i) => (
                    <>
                      <If when={i() === SETTINGS}>
                        <Text role="header" style={{ marginTop: 18, marginBottom: 4, paddingHorizontal: 10, fontSize: 11, fontWeight: 600, color: pageColors().sub }}>{t("main.settings")}</Text>
                      </If>
                      <Item title={t(`main.${id()}`)} symbol={SYMBOLS[id()]} on={page() === id()} count={count(id())} press={() => goPage(id())} />
                    </>
                  )}
                </Each>
              </View>
            }>
              <View style={{ paddingHorizontal: 12, paddingBottom: BAR, gap: 2 }}>
                <Each of={found()} key={(one) => `${one.page} ${one.tool?.id ?? one.key}`}>
                  {(one) => (
                    <View
                      role="button"
                      onPress={() => go(one())}
                      hoverStyle={{ backgroundColor: pageColors().selected }}
                      style={{ height: 34, paddingHorizontal: 8, gap: 9, borderRadius: 9, flexDirection: "row", alignItems: "center" }}
                    >
                      <If when={one().tool} else={<PageIcon name={SYMBOLS[one().page]} />}>
                        {(tool) => <Badge size={22} color={tool()} off={!tool().enabled} />}
                      </If>
                      <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: pageColors().text }}>{one().title}</Text>
                    </View>
                  )}
                </Each>
                <If when={!found().length}>
                  <Text style={{ paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: pageColors().sub }}>{t("search.none", { text: text().trim() })}</Text>
                </If>
              </View>
            </If>
          </Scroll>
        </View>
      </View>
      <View style={{ flex: 1, backgroundColor: pageColors().panel }}>
        <If when={skin().texture?.page}><Texture page /></If>
        <Each of={[page()]} key={(id) => id}>
          {(id) => (
            <>
              <If when={id() === "overview"}><Overview {...props} go={(next, tool) => { if (tool && next === "tools") pick(tool); goPage(next, next === "store" ? tool : undefined); }} /></If>
              <If when={id() === "tools"}><Library run={props.run} store={() => goPage("store")} /></If>
              <If when={id() === "store"}><Store offer={offer()} look={(id) => goPage("store", id)} open={(tool) => { pick(tool); goPage("tools"); }} /></If>
              <If when={PAGE_IDS.indexOf(id()) >= SETTINGS}><Sheet title={t(`main.${id()}`)}><Setting page={id()} welcome={props.welcome} run={props.run} /></Sheet></If>
            </>
          )}
        </Each>
      </View>
    </View>
    </Look.Provider>
  );
}

function Setting(props: { page: Page; welcome: () => void; run: MainProps["run"] }) {
  return (
    <>
      <If when={props.page === "general"}><General /></If>
      <If when={props.page === "launcher"}><Launcher /></If>
      <If when={props.page === "widgets"}><Widgets go={goPage} /></If>
      <If when={props.page === "sync"}><Sync /></If>
      <If when={props.page === "keyboard"}><Keyboard /></If>
      <If when={props.page === "shortcuts"}><Shortcuts /></If>
      <If when={props.page === "bar"}><Bars /></If>
      <If when={props.page === "ai"}><AiPage install={(tool) => goPage("store", tool)} /></If>
      <If when={props.page === "chains"}><Chains run={(id) => props.run(id)} /></If>
      <If when={props.page === "notices"}><Notices /></If>
      <If when={props.page === "backup"}><Backups /></If>
      <If when={props.page === "themes"}><Themes /></If>
      <If when={props.page === "permissions"}><Permissions /></If>
      <If when={props.page === "advanced"}><Advanced /></If>
      <If when={props.page === "about"}><About welcome={props.welcome} /></If>
    </>
  );
}

/** 侧栏的一项。 */
function Item(props: { title: string; symbol: string; on: boolean; count: number; press: () => void }) {
  return (
    <View
      role="tab"
      accessibilityLabel={props.title}
      accessibilityState={{ selected: props.on }}
      onPress={props.press}
      hoverStyle={props.on ? undefined : { backgroundColor: alpha(pageColors().text, 0.05) }}
      style={{ height: 34, paddingHorizontal: 7, gap: 10, borderRadius: 9, flexDirection: "row", alignItems: "center", backgroundColor: props.on ? pageColors().selected : "transparent" }}
    >
      <PageIcon name={props.symbol} />
      <Text style={{ flex: 1, fontSize: 13, fontWeight: props.on ? 600 : 400, color: pageColors().text }}>{props.title}</Text>
      <If when={props.count}>
        <View style={{ height: 18, minWidth: 18, paddingHorizontal: 6, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: accent() }}>
          <Text style={{ fontSize: 11, fontWeight: 600, color: onAccent() }}>{String(props.count)}</Text>
        </View>
      </If>
    </View>
  );
}

/** 侧栏的图标：一小块单色的，不和工具的彩色图标抢。 */
function PageIcon(props: { name: string }) {
  const c = pageColors;
  return (
    <View
      style={{
        width: 22, height: 22, borderRadius: 6, alignItems: "center", justifyContent: "center",
        borderWidth: 0.5, borderColor: alpha(c().text, 0.16), backgroundColor: c().panel,
        backgroundImage: `linear-gradient(${alpha(c().text, 0.02)}, ${alpha(c().text, 0.13)})`,
      }}
    >
      <Symbol name={props.name} size={11} color={c().text} />
    </View>
  );
}

/** 后退、前进。 */
function Steps() {
  const one = (by: number, name: "main.back" | "main.forward", symbol: string, or: string) => (
    <View role="button" accessibilityLabel={t(name)} disabled={!canStep(by)} onPress={() => stepPage(by)} hoverStyle={{ backgroundColor: pageColors().selected }} disabledStyle={{ opacity: 0.35 }} style={{ width: 30, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" }}>
      <Symbol name={symbol} size={12} color={pageColors().text} or={or} />
    </View>
  );
  return (
    <View style={{ flexDirection: "row", padding: 2, borderRadius: 15, backgroundColor: pageColors().water }}>
      {one(-1, "main.back", "chevron.left", "‹")}
      {one(1, "main.forward", "chevron.right", "›")}
    </View>
  );
}

/** 一页的顶栏：标题，右边放这页的操作。 */
export function PageBar(props: { title: string; note?: string; children?: JSX.Element }) {
  return (
    <TitleBar style={{ height: BAR, paddingLeft: 16, paddingRight: 28, gap: 10, alignItems: "center" }}>
      <Steps />
      <Text role="header" style={{ fontSize: 20, fontWeight: 700, color: pageColors().text }}>{props.title}</Text>
      <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: pageColors().sub }}>{props.note ?? ""}</Text>
      {props.children}
    </TitleBar>
  );
}

function Sheet(props: { title: string; children?: JSX.Element }) {
  return (
    <>
      <PageBar title={props.title} />
      <Scroll style={{ flex: 1 }}>
        <View style={{ width: "100%", maxWidth: 820, paddingHorizontal: 28, paddingTop: 4, paddingBottom: 32, gap: 22 }}>{props.children}</View>
      </Scroll>
    </>
  );
}
