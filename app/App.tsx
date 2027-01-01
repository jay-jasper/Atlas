import { Ai, Door, Search, Shell, Tools } from "atlas-native";
import { effect, keymap, mount, openUrl, setFontScale, untracked, UrlScheme } from "nsh";
import * as parts from "nsh/base";
import { Application, Tray, Window, type WindowRef } from "nsh/desktop";
import { onChainRun, openDoor } from "./src/abilities";
import { ai, linkFor, loadAi, presetOf, reason } from "./src/ai";
import { pressTray, trayTrouble } from "./src/trays";
import { inBar, loadBars, moreInBar, startBars } from "./src/bar";
import { t } from "./src/text";
import tray from "./assets/tray.svg";
import trayBusy from "./assets/tray-busy.svg";
import trayPaused from "./assets/tray-paused.svg";
import { loadDeveloper } from "./src/developer";
import { startBackups } from "./src/backup";
import { chainByAbility, chainNames, chainOf, equip, isRunning, play, stopChain } from "./src/chains";
import { bindHotkeys } from "./src/hotkeys";
import { parseLink } from "./src/links";
import { loadLauncher } from "./src/launcher";
import { loadBundled, startMarket, updates } from "./src/market";
import { loadPrefs, pref, setPref } from "./src/prefs";
import { attach, type Given, pausedNames, relearn, run, startAll, tell, unanswered, working } from "./src/runner";
import { loadRates } from "./src/rates";
import { loadApps, loadFolders, loadPast, loadUsage, recordUse } from "./src/search";
import { chinese, inMenuBar, languages, loadGlow, loadLanguage, loadLoginItem, loadMenuBar, shortcut, startShortcut, switchKeyboard } from "./src/settings";
import { settingAt, switchOf } from "./src/find";
import { loadSums } from "./src/sums";
import { loadThings, type Thing, thingOf, things } from "./src/things";
import { loadTheme, skin, skinOf } from "./src/state";
import { lookOf } from "./src/look";
import { shapeOf } from "./src/shapes";
import { commands, loadAliases, loadHome, refreshTools, rowOf, tellSearch, toolOf, tools } from "./src/tools";
import { openGuide } from "./src/ui/AccessibilityGuide";
import { startDesktop } from "./src/ui/Desktop";
import { startGlow } from "./src/ui/Glow";
import { openAsk } from "./src/ui/AskWindow";
import { startDoorAsk } from "./src/ui/DoorAsk";
import { gather } from "./src/ui/Gather";
import { Panel, PANEL_WIDTH, type PanelHandle, type PanelProps } from "./src/ui/Panel";
import { onConnectAi, permissionName } from "./src/ui/Permissions";
import { displayAt, homeArea, panelOrigin, spotOf } from "./src/ui/place";
import { openMain, setUpMain } from "./src/ui/Main";
import { toggleMenuBar, rowFor, shownRows } from "./src/ui/MenuBar";
import { openAssist, openGrid } from "./src/ui/Overlay";
import { loadPicks, picked, pickOver } from "./src/ui/PickBar";
import { showQueue } from "./src/ui/QueueBar";
import { notify, progress } from "./src/ui/Toast";
import { setUpToolWindow, toolWindow } from "./src/ui/ToolWindow";
import { openWelcome } from "./src/ui/Welcome";
import { isNew, learn, nextStep, welcomeStep, welcoming } from "./src/welcome";

const APPS_FRESH_MS = 60_000;

let panel: PanelHandle | undefined;
let window: WindowRef | undefined;
let open = false;
/** 面板现在多宽，和打开时在哪块屏幕上。变宽变窄时留在正中间。 */
let panelWidth = PANEL_WIDTH;
let shownOn: ReturnType<typeof homeArea>;
/** 自己放到了哪；和窗口实际在的地方不一样，就是用户拖走的。 */
let placedAt: { x: number; y: number } | undefined;
const fitWidth = () => {
  if (!shownOn) return window?.setBounds({ size: { width: panelWidth } });
  placedAt = panelOrigin(shownOn, panelWidth, pref("spot"));
  window?.setBounds({ size: { width: panelWidth }, origin: placedAt });
};
let settling: ReturnType<typeof setTimeout> | undefined;
/** 用户拖了面板：记下来，下次还在那。 */
function dragged({ x, y }: { x: number; y: number }): void {
  clearTimeout(settling); // 变宽时先报旧位置再报新位置，以最后一次为准
  if (!open || !placedAt || (Math.abs(x - placedAt.x) < 2 && Math.abs(y - placedAt.y) < 2)) return;
  settling = setTimeout(() => {
    const area = displayAt({ x: x + panelWidth / 2, y })?.visibleBounds;
    if (!open || !area) return;
    shownOn = area;
    placedAt = { x, y };
    setPref("spot", spotOf(area, panelWidth, { x, y }));
  }, 250);
}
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
  switchKeyboard(false);
  panel?.hidden(); // 藏起来以后再清空，下次打开就是干净的
}

function show() {
  const area = homeArea();
  if (!window || !area) return;
  open = true;
  shownOn = area;
  fitWidth();
  switchKeyboard(true);
  window.show(); // 不用 focus()，它会把用户正在用的应用挤到后面
  panel?.shown();
  learn("open");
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

/** 不是从面板里执行的命令：快捷键、菜单栏、主界面。界面有自己窗口的，不经过面板。 */
function start(id: string, input?: Given) {
  if (chainOf(id)) return launch(id);
  const command = commands().get(id);
  if (command && shapeOf(command)) hide();
  run(id, input ?? null);
}
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** 执行一条命令，或者连着做的一条。 */
function launch(id: string, input?: Given) {
  const chain = chainOf(id);
  if (!chain) return run(id, input ?? null);
  hide();
  void play(chain).then((done) => {
    // 只有命令的看得见做了什么；用了能力和 AI 的，说一声
    if (done.ok && chain.steps.some((step) => step.kind === "ability" || step.kind === "ai")) notify(typeof done.value === "string" && done.value.trim() ? done.value.trim().slice(0, 200) : t("chains.done", { name: chain.name || t("chains.unnamed") }));
  });
}
/** “连着做”靠这些做事。 */
function setUpChains() {
  equip({
    command(step) {
      const found = commands().get(step);
      if (!found?.tool.enabled || found.tool.problem) return false;
      start(step);
      return true;
    },
    // 只等到它接了活。要等它做完，用户自己加“等几秒”
    async settled(step) {
      const tool = step.slice(0, step.indexOf("/"));
      for (let i = 0; i < 100 && unanswered(tool); i++) await pause(50);
    },
    ability(key, input) {
      const [tool = "", ability = ""] = key.split("/");
      return Door.run(tool, ability, input as never);
    },
    async ai(text) {
      const main = ai().main;
      if (!main) throw new Error(t("ai.nothing"));
      try {
        return (await Ai.tryOut(main, text)).trim();
      } catch (error) {
        throw new Error(reason(error).text);
      }
    },
    gather,
    say: notify,
  });
  /** 正替 AI 做的那条。 */
  let serving: number | undefined;
  onChainRun({
    run({ id, ability, input }) {
      const chain = chainByAbility(ability);
      const answer = (done: object) => void Door.chainDone({ id, ...done } as never).catch((error: unknown) => console.warn(String(error)));
      if (!chain) return answer({ failed: "It's gone." });
      if (isRunning()) return answer({ failed: "Another chain is running. Try again in a moment." });
      serving = id;
      void play(chain, input).then((done) => {
        if (serving === id) serving = undefined;
        answer(done.ok ? { value: { result: done.value } } : { failed: done.why || "It was stopped." });
      });
    },
    stop(id) {
      if (serving === id) stopChain();
    },
  });
}
/** 按了应用、文件或一项设置的快捷键。 */
async function openThing({ id, kind, value }: Thing) {
  const name = rowOf(id)?.title ?? "";
  if (kind === "place") {
    if (!open) show();
    return panel?.openPlace(id);
  }
  hide();
  recordUse(id);
  if (kind === "tray") return void pressTray(id).catch((error: unknown) => notify(trayTrouble(error, name), true));
  if (kind === "setting") {
    const { page, key } = settingAt(id);
    const one = switchOf(key);
    if (!one) return openSettings(page, key);
    if ((await one.set(!one.on())) === false) return notify(t("settings.loginRefused"), true);
    return notify(t("setting.now", { name, state: t(one.on() ? "setting.on" : "setting.off") }));
  }
  if (!(await (kind === "app" ? Shell.toggleApp(value) : Shell.open(value)))) notify(t("toast.gone", { name }), true);
}
const hotkey = (id: string) => {
  const thing = thingOf(id);
  if (thing) return void openThing(thing);
  if (id.startsWith("atlas.clipboard/")) learn("clipboard");
  void (toolWindow.pressed(id) || start(id));
};
const openSettings: PanelProps["openSettings"] = (page = "general", key) => openMain(page, undefined, key);

function openCard(tool: string) {
  toolWindow.drop();
  if (!open) return openMain("tools", tool);
  panel?.openCard(tool);
}

/** 按了打开 Atlas 的键。教程里试键时，按了有反应就进下一步。 */
function pressed() {
  if (welcomeStep() === "shortcut") return nextStep();
  toggle();
}

function Atlas() {
  effect(() =>
    Tray.set(!inMenuBar() ? null : {
      icon: pausedNames().length ? trayPaused : working().length ? trayBusy : tray,
      onClick: ({ bounds }) => (bounds ? toggleMenuBar(bounds, { search: show, run: (id, input) => { const thing = thingOf(id); return thing ? void openThing(thing) : start(id, input); }, main: openMain, quit: () => void quit() }) : openMain()), // 系统不说图标在哪时，直接开主界面
      tooltip: pausedNames().length ? t("tray.paused", { tools: pausedNames().join(t("guide.and")) }) : "Atlas",
      menu: [
        { label: t("tray.open"), symbol: "magnifyingglass", onSelect: show },
        ...shownRows().filter((id) => id !== "quit").map((id) => {
          const { title, symbol, page } = rowFor(id)!;
          return { label: id === "store" && updates().length ? `${title}，${t("market.count", { count: updates().length })}` : title, symbol, onSelect: () => openMain(page) };
        }),
        { type: "separator" },
        { label: t("tray.quit"), symbol: "power", onSelect: () => void quit() },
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
    openAi(tool, manage) {
      const page = manage && linkFor(tool)?.kind === "chatgpt" ? presetOf("chatgpt")?.page : undefined;
      if (page) return void openUrl(page);
      openSettings("ai");
    },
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
    picked: (text) => (text === null ? pickOver() : picked(text)),
    twice: pressed,
    // 正显示着这个工具时，它那里自己会问
    ask: () => toolWindow.showing() || (open && panel?.showing()) || openAsk(),
    refused: (tool, permission) =>
      notify(t("tool.refused", { tool: toolOf(tool)?.name ?? tool, permission: permissionName(permission) }), true, {
        title: t("tool.allow"),
        run: () => openCard(tool),
      }),
    progress,
  });
  onConnectAi(() => openSettings("ai"));
  setUpMain({ run: start, search: show, welcome: openWelcome });
  setUpToolWindow({ runCommand: (id, input) => run(id, input), openCard, openSettings: () => openSettings() });
  Application.setQuitMode("explicit"); // 没有窗口开着也要留在菜单栏
  // ⌘Q、注销、关机也先收拾好：剪贴板、收在屏幕边的窗口
  Application.setQuitRequestOptions({ system: true });
  Application.on("quitRequest", () => void quit());
  Application.on("reopen", () => openMain()); // 点了程序坞或访达里的图标
  // Windows 上又点了一次图标；打开链接的另外处理
  Application.on("secondInstance", ({ args }) => {
    if (!args.some((arg) => arg.startsWith("atlas:"))) show();
  });
  // 别的都要看它，先读它
  void loadPrefs().then(loadTheme);
  void loadAi().catch((error: unknown) => console.warn(String(error)));
  // 等工具都读好，不然留下的那份里没有它们的快捷键
  setTimeout(() => void startBackups(), 15_000);
  void loadLauncher();
  void loadMenuBar();
  void loadBars().then(startBars);
  void loadUsage();
  void loadPast();
  void loadSums();
  void loadLoginItem();
  void loadFolders();
  void loadRates();
  void Promise.all([loadHome(), loadAliases(), loadThings()]).then(() => {
    refreshTools();
    setUpChains();
    startDoorAsk();
    void startAll();
    void openDoor();
    void startMarket((id) => (toolWindow.showing() ?? (open ? panel?.showing() : null))?.startsWith(`${id}/`) ?? false);
    void isNew().then(async (first) => {
      if (first) return openWelcome();
      // 自己点开的，给他看主界面；登录时自动启动的不弹。开了登录启动又自己点开的，再点一次图标就有
      if (!(await Application.launchAtLogin().catch(() => false))) openMain();
    });
  });
  void loadDeveloper();
  void loadPicks();
  startDesktop();
  UrlScheme.on("open", ({ url }) => {
    const link = parseLink(url);
    // 网页也能打开这种链接，所以只让它打开界面，动手的事由用户在界面里做
    if (!link) return;
    if (!commands().has(link.id)) return notify(t("link.missing"), true);
    if (commands().get(link.id)!.mode !== "action") run(link.id, link.input);
  });
  bindHotkeys(hotkey);
  void loadLanguage();
  void loadGlow();
  startGlow();
  // 换了语言，应用和工具的名字也跟着换
  effect(() => {
    void loadBundled();
    appsLoadedAt = 0;
    refreshApps();
    untracked(refreshTools);
  });
  let spoken = languages().join();
  effect(() => {
    const now = languages().join();
    if (now === spoken) return;
    spoken = now;
    untracked(relearn);
  });
  // 搜得多宽、认不认拼音；拼音是放进去的时候算的，换了要重新放
  effect(() => {
    Search.setOptions(pref("care"), pref("pinyin"));
    untracked(() => {
      appsLoadedAt = 0;
      refreshApps();
      tellSearch();
    });
  });
  effect(() => {
    chainNames();
    things();
    untracked(tellSearch);
  });
  effect(() => setFontScale(pref("size") === 1 ? "system" : pref("size")));
  effect(() => Shell.watchTwice(pref("twice")));
  effect(() => {
    Tools.setLook({ languages: languages(), language: languages()[0] ?? "en", chinese: chinese(), ...lookOf(skin()) }, Object.fromEntries(tools().map((tool) => [tool.id, { ...lookOf(skinOf(tool.id), tool), bar: inBar(tool.id), bars: moreInBar(tool) }])));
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
        node.on("boundsChange", ({ bounds }) => dragged(bounds.origin));
      }}
      onFocusChange={({ focused }) => {
        if (!focused) hide();
      }}
    >
      <Panel close={hide} resize={(width) => { panelWidth = width; fitWidth(); }} notify={notify} openSettings={openSettings} runCommand={launch} handle={(p) => (panel = p)} />
    </Window>
  );
}

// 工具借 Atlas 的引擎运行。打包只带主程序用到的零件，这里整个用一遍，工具要的才都在；`package.sh` 会查
(globalThis as { parts?: unknown }).parts = parts;
mount(() => <Atlas />);
