// 工具自己的窗口：光标旁的小窗、屏幕底边的横条、屏幕侧边的竖条。同一时间只有一扇，不抢走用户正在用的应用。
import { Shell } from "atlas-native";
import { type InputRef, signal, effect, keymap, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Window, type WindowRef } from "nsh/desktop";
import { t } from "../text";
import { chromeOf, tell } from "../runner";
import { switchKeyboard } from "../settings";
import { type Near, placed, type Placed, type Shape } from "../shapes";
import { fontOf, glass, Skinned, skinOf } from "../state";
import type { KnownCommand } from "../tools";
import { type Action, ActionMenu } from "./ActionMenu";
import { Dark, Symbol } from "./parts";
import { displayAt, onScreen } from "./place";
import { Texture } from "./Texture";
import { bindTool, toolActions } from "./toolKeys";
import { ToolView } from "./ToolView";

/** 搜索框那行多高，最右边"一直开着"的图钉占多宽。 */
const TOP = { caret: 44, side: 44, bottom: 50 };
const PIN = 40;
/** 最多等多久光标的位置。等不到就先放在屏幕中间。 */
const WAIT_MS = 250;
const HOLD_MS = 30;

interface Shown extends Placed {
  command: KnownCommand;
  shape: Shape;
}
const shown = signal<Shown | null>(null);
/** 给工具的搜索文字。 */
const text = signal("");
const menu = signal<Action[] | null>(null);
/** 点了别处也不收起。 */
const kept = signal(false);
/** 只有侧边的能一直开着。 */
const stays = () => kept() && shown()?.shape === "side";
let window: WindowRef | undefined;
let input: InputRef | undefined;
let visible = false;
let focused = false;
/** 第几次打开；等光标位置的时候又关了或换了，就不打开。 */
let turn = 0;

export interface ToolWindowProps {
  runCommand: (id: string, input?: { text?: string }) => void;
  openCard: (tool: string) => void;
  openSettings: () => void;
}
let does: ToolWindowProps;
export const setUpToolWindow = (props: ToolWindowProps) => void (does = props);

const idOf = () => shown()?.command.tool.id;
const type = (value: string) => {
  text.set(value);
  const id = idOf();
  if (id) tell(id, "query", { text: value });
};

/** 窗口平时只有主体那么大，不挡旁边的应用；预览出来才变大。 */
function fit(beside: boolean): void {
  const now = shown();
  if (!now) return;
  const { origin } = now.window;
  window?.setBounds(beside ? now.window : { origin: { x: origin.x + now.main.origin.x, y: origin.y + now.main.origin.y }, size: now.main.size });
}

function open(): void {
  const now = shown();
  if (!now) return;
  if (!window) {
    window = Window.open(() => <ToolWindow />, {
      id: "tool", kind: "popup", level: "aboveDock", closeOnBlur: false, closeOnEscape: false, transparent: true,
      defaultSize: now.window.size,
    });
    window.on("focusChange", (event) => {
      ({ focused } = event);
      if (focused || !visible) return;
      if (stays()) clear(); // 不留着选中项和预览
      else toolWindow.hide();
    });
  }
  fit(false);
  switchKeyboard(true);
  window.show(); // 和面板一样，不用 focus()
  setTimeout(() => input?.focus(), 0);
}

const near = () =>
  Promise.race([
    Shell.typingAt().then((at): Near | null => at && { kind: at.kind as Near["kind"], origin: onScreen(at), size: { width: at.width, height: at.height } }),
    new Promise<null>((done) => setTimeout(() => done(null), WAIT_MS)),
  ]).catch(() => null);

/** 按着快捷键打开时，一直看着那几个键松开没有。 */
let holding: ReturnType<typeof setInterval> | undefined;
let stepped = false;
function watchKeys(): void {
  clearInterval(holding);
  holding = undefined;
  stepped = false;
  const keys = Shell.modifiers();
  if (!keys) return;
  holding = setInterval(() => {
    if ((Shell.modifiers() & keys) === keys) return;
    clearInterval(holding);
    holding = undefined;
    const id = idOf();
    if (stepped && visible && id) tell(id, "key", { key: "enter" });
  }, HOLD_MS);
}

export const toolWindow = {
  /** 正显示哪条命令。 */
  showing: () => (visible ? (shown()?.command.id ?? null) : null),
  async show(command: KnownCommand, shape: Shape): Promise<void> {
    const mine = ++turn;
    visible = true;
    watchKeys();
    text.set("");
    menu.set(null);
    const put = (at: Near | null) => {
      const display = displayAt(at?.origin);
      if (!display) return;
      const place = placed(shape, display.visibleBounds, display.bounds, at);
      shown.set({ command, shape, ...place });
      tell(command.tool.id, "window", { shape, preview: place.preview, ...place.main.size, top: TOP[shape], end: shape === "side" ? PIN : 12 });
    };
    put(null);
    if (shape === "caret") {
      const at = await near();
      if (mine !== turn) return;
      if (at) put(at);
    }
    open();
  },
  hide(): void {
    if (!visible) return;
    turn++;
    visible = false;
    clearInterval(holding);
    holding = undefined;
    window?.hide();
    switchKeyboard(false);
    menu.set(null);
    const id = idOf();
    if (!id || !chromeOf(id).unsaved) shown.set(null); // 没存的留着，下次接着写
  },
  /** 做完了。一直开着的只把键盘还给用户的应用。 */
  finish(): void {
    if (stays()) Shell.releaseKeyboard();
    else toolWindow.hide();
  },
  /** 别处要显示这个工具：同一个界面不能同时在两个地方。 */
  drop(): void {
    toolWindow.hide();
    shown.set(null);
  },
  /** 按了一条命令的快捷键。窗口已经开着就由它处理，返回 `true`。 */
  pressed(id: string): boolean {
    const now = shown();
    if (now?.command.id !== id) return false;
    if (!visible) {
      if (!chromeOf(now.command.tool.id).unsaved) return false;
      visible = true;
      open();
    } else if (holding) {
      // 还按着：往下选一条，松手时粘贴
      stepped = true;
      tell(now.command.tool.id, "key", { key: "down" });
    } else if (stays() && !focused) window?.show();
    else toolWindow.hide();
    return true;
  },
  setQuery: type,
  key(key: string): void {
    if (key === "escape") back();
    else if (key === "mod+k") openMenu();
    else if (key === "mod+,") openSettings();
    else if (key === "mod+w") toolWindow.hide();
  },
};

/** 退一层；已经在最外面就收起。 */
function back(): void {
  const id = idOf();
  if (id && text()) type("");
  else if (id && chromeOf(id).inner) tell(id, "back");
  else toolWindow.hide();
}
function openMenu(): void {
  const id = idOf();
  if (id) menu.set(toolActions(id, does.runCommand, does.openCard));
}
function openSettings(): void {
  toolWindow.hide();
  does.openSettings();
}
const clear = () => {
  const id = idOf();
  if (id) tell(id, "key", { key: "clear" });
};

function ToolWindow() {
  const skin = () => skinOf(idOf());
  const colors = () => skin().colors;
  const chrome = () => chromeOf(idOf() ?? "");
  const typing = () => (chrome().search ?? shown()?.command.search) !== false;
  const always = { when: "always", scope: "window" } as const;
  keymap.bind("escape", back, always);
  keymap.bind("mod+k", openMenu, always);
  keymap.bind("mod+,", openSettings, always);
  keymap.bind("mod+w", () => toolWindow.hide(), always);
  bindTool(idOf, typing, () => shown()?.shape === "bottom");
  effect(() => fit(chrome().beside ?? false));
  // 从表单回到列表，接着打字
  effect(() => {
    if (typing()) setTimeout(() => input?.focus(), 0);
  });
  return (
    <Dark.Provider value={() => skin().dark}>
    <Skinned.Provider value={skin}>
    <View class={fontOf(skin())} style={{ flex: 1 }}>
      <Each of={shown() ? [shown()!] : []} key={(s) => s.command.id}>
        {(now) => {
          // 贴着没有预览的那一边，窗口变大时主体不动
          const box = () => ({ position: "absolute" as const, ...now().main.size, ...{ right: { left: 0, top: 0 }, left: { right: 0, top: 0 }, above: { left: 0, bottom: 0 } }[now().preview] });
          const pinned = () => now().shape === "side";
          /** 搜索框那行，不盖住右边归工具画的部分。 */
          const head = () => {
            const { width, height } = now().main.size;
            const own = width - (typing() ? (chrome().corner ?? 0) : 0) - (pinned() ? PIN : 0);
            const top = TOP[now().shape];
            return { position: "absolute" as const, width: own, height: top, ...{ right: { left: 0, top: 0 }, left: { right: width - own, top: 0 }, above: { left: 0, bottom: height - top } }[now().preview] };
          };
          const closeMenu = () => {
            menu.set(null);
            input?.focus();
          };
          return (
            <>
              <If when={chrome().beside}>
                {/* 预览出来以后，点空白处就收起 */}
                <View accessible={false} testID="blank" onPress={() => (stays() ? clear() : toolWindow.hide())} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
              </If>
              <View style={{ ...box(), ...glass(skin()), borderRadius: now().shape === "caret" ? 16 : 20 }}><Texture /></View>
              <ToolView tool={now().command.tool.id} focus={!typing()} style={chrome().beside ? { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 } : box()} />
              <View style={{ ...head(), paddingLeft: now().shape === "caret" ? 14 : 18, paddingRight: 8, flexDirection: "row", alignItems: "center", gap: 9 }}>
                <If
                  when={typing()}
                  else={
                    <>
                      <View role="button" accessibilityLabel={t("nav.back")} onPress={() => (chrome().inner ? tell(now().command.tool.id, "back") : toolWindow.hide())} style={{ height: 26, paddingHorizontal: 9, borderRadius: 7, justifyContent: "center", backgroundColor: colors().selected }}>
                        <Text style={{ fontSize: 13, color: colors().text }}>{t("nav.back")}</Text>
                      </View>
                      <Text role="header" style={{ numberOfLines: 1, flex: 1, fontSize: 15, color: colors().text }}>{chrome().title ?? now().command.title}</Text>
                    </>
                  }
                >
                  <Symbol name="magnifyingglass" size={15} color={colors().sub} />
                  <Input
                    ref={input}
                    testID="tool-search"
                    autoFocus
                    autoCorrect={false}
                    autoCapitalize="none"
                    submitBehavior="submit"
                    accessibilityLabel={chrome().placeholder ?? t("search.hint")}
                    placeholder={chrome().placeholder ?? ""}
                    value={text()}
                    onChange={({ value }) => type(value)}
                    style={{ flex: 1, fontSize: 15, color: colors().text, placeholderColor: colors().sub }}
                  />
                </If>
              </View>
              <If when={pinned()}>
                <View
                  role="switch"
                  accessibilityLabel={t("window.keep")}
                  accessibilityState={{ checked: kept() }}
                  onPress={() => kept.update((on) => !on)}
                  style={{
                    position: "absolute", top: 7, right: PIN - 30, width: 30, height: 30,
                    borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: kept() ? colors().selected : "transparent",
                  }}
                >
                  <Symbol name={kept() ? "pin.fill" : "pin"} size={15} color={kept() ? colors().text : colors().sub} />
                </View>
              </If>
              <If when={menu()}>
                {(actions) => (
                  <View accessible={false} onPress={closeMenu} style={box()}>
                    <ActionMenu actions={actions()} close={closeMenu} />
                  </View>
                )}
              </If>
            </>
          );
        }}
      </Each>
    </View>
    </Skinned.Provider>
    </Dark.Provider>
  );
}
