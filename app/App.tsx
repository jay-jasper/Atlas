import { Shell, Tools } from "atlas-native";
import { effect, keymap, mount, untracked } from "nsh";
import { Application, Tray, Window, type WindowRef } from "nsh/desktop";
import { t } from "nsh/i18n";
import tray from "./assets/tray.svg";
import trayPaused from "./assets/tray-paused.svg";
import { loadDeveloper } from "./src/developer";
import { bindHotkeys } from "./src/hotkeys";
import { attach, pausedNames, run, startAll } from "./src/runner";
import { loadApps, loadUsage } from "./src/search";
import { chinese, englishKeyboard, loadEnglishKeyboard, loadLanguage, shortcut, startShortcut } from "./src/settings";
import { colors, isDark, loadTheme } from "./src/state";
import { loadMap, refreshTools, toolOf } from "./src/tools";
import { openGuide } from "./src/ui/AccessibilityGuide";
import { openAsk } from "./src/ui/AskWindow";
import { Panel, PANEL_WIDTH, type PanelHandle } from "./src/ui/Panel";
import { permissionName } from "./src/ui/Permissions";
import { activeArea } from "./src/ui/place";
import { openAssist, openGrid } from "./src/ui/Overlay";
import { showQueue } from "./src/ui/QueueBar";
import { openSettings } from "./src/ui/Settings";
import { notify, progress } from "./src/ui/Toast";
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
  Tools.settled();
  await Tools.leave().catch((error: unknown) => console.warn(String(error)));
  Application.quit();
}

const toggle = () => (open ? hide() : show());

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
      if (!open) show();
      panel?.showTool(command);
    },
    openCard(tool) {
      if (!open) show();
      panel?.openCard(tool);
    },
    close: hide,
    back: () => panel?.back(),
    showing: () => (open ? (panel?.showing() ?? null) : null),
    setQuery: (text) => panel?.setQuery(text),
    key: (key) => panel?.key(key),
    notify,
    guide: openGuide,
    grid: openGrid,
    assist: openAssist,
    queue: showQueue,
    // 面板里正显示这个工具时，面板自己会问
    ask: () => open && panel?.showing() || openAsk(),
    refused: (tool, permission) =>
      notify(t("tool.refused", { tool: toolOf(tool)?.name ?? tool, permission: permissionName(permission) }), true, {
        title: t("tool.allow"),
        run() {
          if (!open) show();
          panel?.openCard(tool);
        },
      }),
    progress,
  });
  Application.setQuitMode("explicit"); // 没有窗口开着也要留在菜单栏
  // ⌘Q、注销、关机也先收拾好：剪贴板、收在屏幕边的窗口
  Application.setQuitRequestOptions({ system: true });
  Application.on("quitRequest", () => void quit());
  void loadTheme();
  void loadUsage();
  void loadMap().then(() => {
    refreshTools();
    void startAll();
    void loadWelcome().then((first) => first && show());
  });
  void loadDeveloper();
  bindHotkeys((id) => run(id));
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
    const { panel: background, text, sub, selected, shore } = colors();
    Tools.setLook({ chinese: chinese(), dark: isDark(), colors: { panel: background, text, sub, selected, shore } });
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
