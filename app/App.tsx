import { Shell, Tools } from "atlas-native";
import { effect, keymap, mount, untracked, UrlScheme } from "nsh";
import { Application, Tray, Window, type WindowRef } from "nsh/desktop";
import { t } from "./src/text";
import tray from "./assets/tray.svg";
import trayPaused from "./assets/tray-paused.svg";
import { loadDeveloper } from "./src/developer";
import { bindHotkeys } from "./src/hotkeys";
import { parseLink } from "./src/links";
import { startMarket } from "./src/market";
import { attach, pausedNames, run, startAll, tell } from "./src/runner";
import { loadRates } from "./src/rates";
import { loadApps, loadFolders, loadUsage } from "./src/search";
import { chinese, englishKeyboard, loadEnglishKeyboard, loadLanguage, shortcut, startShortcut } from "./src/settings";
import { colors, isDark, loadTheme, panelFill } from "./src/state";
import { shapeOf } from "./src/shapes";
import { commands, loadHome, refreshTools, toolOf } from "./src/tools";
import { openGuide } from "./src/ui/AccessibilityGuide";
import { startDesktop } from "./src/ui/Desktop";
import { openAsk } from "./src/ui/AskWindow";
import { Panel, PANEL_WIDTH, type PanelHandle } from "./src/ui/Panel";
import { permissionName } from "./src/ui/Permissions";
import { activeArea } from "./src/ui/place";
import { openAssist, openGrid } from "./src/ui/Overlay";
import { showQueue } from "./src/ui/QueueBar";
import { openSettings } from "./src/ui/Settings";
import { notify, progress } from "./src/ui/Toast";
import { setUpToolWindow, toolWindow } from "./src/ui/ToolWindow";
import { Welcome } from "./src/ui/Welcome";
import { loadWelcome, nextStep, welcomeStep, welcoming } from "./src/welcome";

const APPS_FRESH_MS = 60_000;

let panel: PanelHandle | undefined;
let window: WindowRef | undefined;
let open = false;
let appsLoadedAt = 0;

function refreshApps() {
  if (Date.now() - appsLoadedAt < APPS_FRESH_MS) return;
  appsLoadedAt = Date.now();
  void loadApps(chinese());
}

function hide() {
  if (!open) return;
  open = false;
  window?.hide();
  if (englishKeyboard()) Shell.englishKeyboard(false);
  panel?.hidden(); // 藏起来以后再清空，下次打开就是干净的
}

function show() {
  const area = activeArea();
  if (!window || !area) return;
  open = true;
  window.setBounds({
    origin: { x: area.origin.x + (area.size.width - PANEL_WIDTH) / 2, y: area.origin.y + area.size.height * 0.15 },
  });
  if (englishKeyboard()) Shell.englishKeyboard(true);
  window.show(); // 不用 focus()，它会把用户正在用的应用挤到后面
  panel?.shown();
  refreshApps();
}

/** 正常退出，不算崩溃。 */
async function quit() {
  hide(); // 键盘也要换回来
  toolWindow.hide();
  Tools.settled();
  await Tools.leave().catch((error: unknown) => console.warn(String(error)));
  Application.quit();
}

const toggle = () => (open ? hide() : show());

/** 按了一条命令的快捷键。界面有自己窗口的，不经过面板。 */
function hotkey(id: string) {
  if (toolWindow.pressed(id)) return;
  const command = commands().get(id);
  if (command && shapeOf(command)) hide();
  run(id);
}

function openCard(tool: string) {
  toolWindow.drop();
  if (!open) show();
  panel?.openCard(tool);
}

/** 按了打开 Atlas 的键。首次启动试键时，按了有反应就进下一步。 */
function pressed() {
  if (welcomeStep() !== "shortcut") return toggle();
  nextStep();
  if (!open) show();
}

function Atlas() {
  effect(() =>
    Tray.set({
      icon: pausedNames().length ? trayPaused : tray, onClick: toggle,
      tooltip: pausedNames().length ? t("tray.paused", { tools: pausedNames().join(t("guide.and")) }) : "Atlas",
      menu: [
        { label: t("tray.open"), onSelect: show },
        { label: t("tray.settings"), onSelect: openSettings },
        { type: "separator" },
        { label: t("tray.quit"), onSelect: () => void quit() },
      ],
    }),
  );

  attach({
    showTool(command) {
      // 从面板里打开的就在面板里看
      const shape = open ? null : shapeOf(command);
      if (shape) {
        panel?.back(); // 同一个工具的界面不能同时在两个地方
        return void toolWindow.show(command, shape);
      }
      toolWindow.drop();
      tell(command.tool.id, "window");
      if (!open) show();
      panel?.showTool(command);
    },
    openCard,
    close: () => (toolWindow.showing() ? toolWindow.finish() : hide()),
    back: () => (toolWindow.showing() ? toolWindow.finish() : panel?.back()),
    showing: () => toolWindow.showing() ?? (open ? (panel?.showing() ?? null) : null),
    setQuery: (text) => (toolWindow.showing() ? toolWindow : panel)?.setQuery(text),
    key: (key) => (toolWindow.showing() ? toolWindow : panel)?.key(key),
    notify,
    guide: openGuide,
    grid: openGrid,
    assist: openAssist,
    queue: showQueue,
    // 正显示着这个工具时，它那里自己会问
    ask: () => toolWindow.showing() || (open && panel?.showing()) || openAsk(),
    refused: (tool, permission) =>
      notify(t("tool.refused", { tool: toolOf(tool)?.name ?? tool, permission: permissionName(permission) }), true, {
        title: t("tool.allow"),
        run: () => openCard(tool),
      }),
    progress,
  });
  setUpToolWindow({ runCommand: (id, input) => run(id, input), openCard, openSettings });
  Application.setQuitMode("explicit"); // 没有窗口开着也要留在菜单栏
  // ⌘Q、注销、关机也先收拾好：剪贴板、收在屏幕边的窗口
  Application.setQuitRequestOptions({ system: true });
  Application.on("quitRequest", () => void quit());
  // Windows 上又点了一次图标；打开链接的另外处理
  Application.on("secondInstance", ({ args }) => {
    if (!args.some((arg) => arg.startsWith("atlas:"))) show();
  });
  void loadTheme();
  void loadUsage();
  void loadFolders();
  void loadRates();
  void loadHome().then(() => {
    refreshTools();
    void startAll();
    void startMarket((id) => (toolWindow.showing() ?? (open ? panel?.showing() : null))?.startsWith(`${id}/`) ?? false);
    void loadWelcome().then((first) => first && show());
  });
  void loadDeveloper();
  startDesktop();
  UrlScheme.on("open", ({ url }) => {
    const link = parseLink(url);
    // 网页也能打开这种链接，所以只让它打开界面，动手的事由用户在界面里做
    if (!link) return;
    if (!commands().has(link.id)) return notify(t("link.missing"), true);
    if (commands().get(link.id)!.mode === "view") run(link.id, link.input);
  });
  bindHotkeys(hotkey);
  void loadLanguage();
  void loadEnglishKeyboard();
  // 换了语言，应用的名字也跟着换
  effect(() => {
    chinese();
    appsLoadedAt = 0;
    refreshApps();
    untracked(refreshTools);
  });
  effect(() => {
    const { panel: background, text, sub, selected, shore, land } = colors();
    Tools.setLook({ chinese: chinese(), dark: isDark(), colors: { panel: background, text, sub, selected, shore, land, fill: panelFill() } });
  });
  void startShortcut(pressed).then((ok) => {
    if (!ok && !welcoming()) notify(t("hotkey.taken", { keys: keymap.label(shortcut()) }), true);
  });
  // 面板一直在，只是藏起来，这样按下快捷键马上就能打字。
  return (
    <Window
      id="panel"
      kind="popup"
      closeOnBlur={false}
      closeOnEscape={false}
      transparent
      sizeToContent="height"
      defaultSize={{ width: PANEL_WIDTH, height: 330 }}
      ref={(node) => {
        window = node;
        node.hide();
      }}
      onFocusChange={({ focused }) => {
        if (!focused) hide();
      }}
    >
      <If when={!welcoming()} else={<Welcome close={hide} />}>
        <Panel close={hide} notify={notify} openSettings={openSettings} runCommand={(id, input) => run(id, input)} handle={(p) => (panel = p)} />
      </If>
    </Window>
  );
}

mount(() => <Atlas />);
