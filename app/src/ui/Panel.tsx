import { cleanup, createMotion, type JSX, Clipboard, computed, effect, keymap, platform, Scroll, type ScrollRef, signal, Text, View } from "nsh";
import type { InputRef } from "nsh";
import { Shell, Tools } from "atlas-native";
import { openInstall } from "./Install";
import { Input } from "nsh/base";
import { t, words } from "../text";
import { type Direction, keyOf, LOOK, step, stops, targetOf } from "../home";
import { checkMarket, during, fetchOffer, findOffers, isBusy, marketTime, type Offer, offers, offline, reasonOf, updateAll, updates } from "../market";
import { CATEGORIES, type CategoryId } from "../categories";
import { answers, askAnswers, chromeOf, pausedTools, pickAnswer, pickRow, resume, tell } from "../runner";
import { createSearch, FILES_PAGE, findFiles, isRunning, readRunning, recentFiles, recordUse, type Row } from "../search";
import { colors, glass } from "../state";
import { alpha } from "../theme";
import { commands, homeCards, homeIcons, homeStyle, isOnHome, type KnownCommand, moveCard, moveIcon, seen, showCard, type Tool, toggleOnHome, toolOf, tools, widenCard } from "../tools";
import { type Action, ActionMenu, MENU_HEIGHT } from "./ActionMenu";
import { onDesktop, toggleDesktop } from "./Desktop";
import { cardShapes, Home } from "./Home";
import { hasPreview, Preview } from "./Preview";
import { RowIcon } from "./RowIcon";
import { ToolCard } from "./ToolCard";
import { Texture } from "./Texture";
import { bindTool, toolActions } from "./toolKeys";
import { ToolView } from "./ToolView";
import { Button, Choice, Symbol, Toggle } from "./parts";
import { loadLoginItem, openAtLogin, opensAtLogin, shortcut } from "../settings";
import { goTo, welcomeStep } from "../welcome";

export const PANEL_WIDTH = 800;
const ROW = 40;
const VISIBLE_ROWS = 8;
/** `path` 里写这个就是市场。工具编号都有点，不会重。 */
const MARKET = "market";

export interface PanelHandle {
  /** 面板打开了。刚才停在工具里就留在那，否则从头开始。 */
  shown(): void;
  /** 面板收起来了。 */
  hidden(): void;
  showTool(command: KnownCommand): void;
  openCard(tool: string): void;
  /** 退一层。 */
  back(): void;
  /** 正在显示哪条命令的界面。 */
  showing(): string | null;
  setQuery(text: string): void;
  /** 焦点在工具里时，它转来的键。 */
  key(key: string): void;
}

/** 收起来多久以内，再打开还在原来的工具里。 */
const STAY_MS = 5 * 60_000;

export interface PanelProps {
  /** 关掉面板。 */
  close: () => void;
  /** 面板关了以后，在屏幕下方说一句话。 */
  notify: (text: string, failed?: boolean) => void;
  openSettings: () => void;
  /** 执行工具的一条命令。 */
  runCommand: (id: string, input?: { text?: string }) => void;
  handle?: (panel: PanelHandle) => void;
}

const folder = (path: string) => path.split("/").at(-2) ?? "";

/** 换一层时淡入。系统设了减弱动态效果，motion 会自己直接到位。 */
function Enter(props: { children?: JSX.Element }) {
  const motion = createMotion({ enter: "fadeIn", duration: 150 });
  return <View style={motion.style}>{props.children}</View>;
}

export function Panel(props: PanelProps) {
  const query = signal("");
  /** 选中第几条；-1 是没有选中。 */
  const cursor = signal(-1);
  /** 从首页一层层进到哪：`""` 是全部工具，其他是一个工具的全部命令。空的是首页。 */
  const path = signal<string[]>([]);
  const listing = () => path().at(-1);
  /** 正在显示哪条命令的界面。 */
  const tool = signal<KnownCommand | null>(null);
  /** 给工具的搜索文字，和 Atlas 自己的分开。 */
  const toolText = signal("");
  /** 打开了哪个工具的工具卡。 */
  const card = signal<string | null>(null);
  /** 首页上选中的一处，见 `keyOf`。 */
  const stop = signal<string | null>(null);
  /** `⌘K` 菜单里的事；`null` 是没打开。 */
  const menu = signal<Action[] | null>(null);
  /** 正在用方向键挪图标。 */
  const moving = signal(false);
  /** 正在编辑首页：点一下不执行，搜到的命令点了放上首页。 */
  const editing = signal(false);
  /** 用户正在用的应用。 */
  const front = signal<string | null>(null);
  const commandHeld = signal(false);
  /** 面板开着没有。 */
  const visible = signal(false);
  /** 打开面板时，用户在别的应用里选中的文字。 */
  const selected = signal<string | null>(null);
  const forget = () => {
    if (selected() === null) return;
    selected.set(null);
    askAnswers(null);
  };
  const answering = () => selected() !== null && answers().length > 0 && !searching() && !path().length && !inside();
  const found = createSearch(query);
  const searching = () => query().trim() !== "";
  /** "文件"那一页：空着是最近打开的，打字只找文件。 */
  const inFiles = () => listing() === FILES_PAGE && !inside();
  const files = signal<Row[] | null>(null);
  effect(() => {
    if (!inFiles()) return;
    const text = query().trim();
    let current = true;
    const timer = setTimeout(() => {
      void (text ? findFiles(text) : recentFiles()).then((rows) => {
        if (!current) return;
        files.set(rows);
        cursor.set(text && rows.length ? 0 : -1);
      });
    }, text ? 120 : 0);
    cleanup(() => {
      current = false;
      clearTimeout(timer);
    });
  });
  const rows = computed<Row[]>(() => {
    const id = listing();
    if (answering()) return answers().map((answer, i) => ({ id: String(i), kind: "result" as const, title: answer.title, value: answer.note ?? "" }));
    if (id === MARKET) return findOffers(query(), category()).map((offer) => ({ id: offer.id, kind: "offer" as const, title: offer.name, value: offer.summary }));
    if (id === FILES_PAGE) return files() ?? [];
    if (searching() || id === undefined) return editing() ? found().filter((row) => row.kind === "command") : found();
    const wanted = toolOf(id);
    if (wanted) return seen(wanted).map((c) => ({ id: c.id, kind: "command" as const, title: c.title, value: "" }));
    // 停用的排在最后
    return [...tools()].sort((a, b) => Number(b.enabled) - Number(a.enabled)).map((tool) => ({ id: tool.id, kind: "tool" as const, title: tool.name, value: "" }));
  });
  const inMarket = () => listing() === MARKET && !inside();
  const category = signal<CategoryId | "all">("all");
  const inside = () => tool() !== null || card() !== null;
  const atHome = () => !searching() && !path().length && !inside() && !answering();
  /** 有没有输入框：工具卡和写了不要搜索框的界面没有。 */
  const typing = computed(() => {
    const open = tool();
    return !card() && (!open || (chromeOf(open.tool.id).search ?? open.search) !== false);
  });
  // 从表单回到列表，输入框重新出现，接着打字
  effect(() => {
    if (typing()) setTimeout(() => input?.focus(), 0);
  });
  let input: InputRef | undefined;
  let scroller: ScrollRef | undefined;
  let scrolled = 0;

  const type = (text: string) => {
    query.set(text);
    cursor.set(text.trim() ? 0 : -1);
    stop.set(null);
    moving.set(false);
    scrolled = 0;
    scroller?.scrollTo({ y: 0, animated: false });
  };

  const move = (step: number) => {
    const last = rows().length - 1;
    if (last < 0) return;
    const next = Math.min(Math.max(cursor() + step, 0), last);
    cursor.set(next);
    const top = next * ROW;
    const height = VISIBLE_ROWS * ROW;
    const to = top < scrolled ? top : top + ROW > scrolled + height ? top + ROW - height : scrolled;
    if (to !== scrolled) scroller?.scrollTo({ y: (scrolled = to), animated: false });
  };

  const goTo = (to: string[]) => {
    type("");
    files.set(null);
    tool.set(null);
    card.set(null);
    path.set(to);
  };
  const openCard = (id: string) => {
    goTo([]);
    card.set(id);
  };
  const typeInTool = (text: string) => {
    toolText.set(text);
    const id = tool()?.tool.id;
    if (id) tell(id, "query", { text });
  };
  const openMarket = (text = "") => {
    goTo([MARKET]);
    category.set("all");
    if (text) type(text);
    void checkMarket();
  };
  const take = async (offer: Offer) => {
    if (offer.installed) return openCard(offer.id);
    if (isBusy(offer.id)) return;
    try {
      await openInstall([await during(offer.id, () => fetchOffer(offer))]);
    } catch (error) {
      props.notify(t("market.failed", { reason: reasonOf(error) }), true);
    }
  };
  /** 退一层；已经在最外面就关掉。 */
  const back = () => {
    const open = tool();
    if (moving()) moving.set(false);
    else if (card()) goTo([]);
    else if (open && toolText()) typeInTool("");
    else if (open && chromeOf(open.tool.id).inner) tell(open.tool.id, "back");
    else if (open) goTo([]);
    else if (query()) type("");
    else if (path().length) goTo(path().slice(0, -1));
    else if (editing()) editing.set(false);
    else if (answering()) forget();
    else props.close();
  };

  const runCommand = (id: string, input?: { text?: string }) => {
    props.runCommand(id, input);
  };

  /** 看一个工具的全部：给内容的打开它的界面，其他的列出命令。 */
  const openTool = (open: Tool) => {
    const view = open.widget === "list" ? open.commands.find((c) => c.mode === "view") : undefined;
    if (view) runCommand(view.id);
    else goTo([open.id]);
  };
  const act = (key: string) => {
    const target = targetOf(key);
    if (target.kind === "all") goTo([""]);
    else if (editing()) {
      if (target.kind !== "icon") return;
      stop.set(key);
      moving.set(true);
    }
    else if (target.kind === "row") pickRow(target.tool, target.id);
    else runCommand(target.id);
  };
  const homeStops = () => stops(homeStyle(), cardShapes(), homeIcons());
  /** 选中的还在不在；卡片的内容可能刚换过。 */
  const chosen = () => (atHome() && homeStops().some((s) => s.key === stop()) ? stop() : null);

  const run = async (row: Row | undefined) => {
    if (!row) return;
    if (row.kind === "tool") return goTo([...path(), row.id]);
    if (row.kind === "place") return goTo([row.id]);
    if (row.kind === "result") return pickAnswer(answers()[Number(row.id)]!);
    if (row.kind === "offer") return void take(offers().find((offer) => offer.id === row.id)!);
    if (row.kind === "command") return editing() ? toggleOnHome(row.id) : runCommand(row.id);
    props.close();
    if (row.kind === "answer") {
      await Clipboard.writeText(row.value);
      props.notify(t("toast.copied", { text: row.value }));
      return;
    }
    recordUse(row.id);
    if (!(await Shell.open(row.value))) props.notify(t("toast.gone", { name: row.title }), true);
  };

  const copy = async (text: string, said: string) => {
    props.close();
    await Clipboard.writeText(text);
    props.notify(said);
  };

  const actionsOf = (row: Row): Action[] => {
    if (row.kind === "answer") return [{ title: t("action.copy"), run: () => void run(row) }];
    if (row.kind === "result") return [{ title: t("action.run"), run: () => void run(row) }, { title: t("action.card"), run: () => openCard(answers()[Number(row.id)]!.tool) }];
    if (row.kind === "tool") return [{ title: t("action.open"), run: () => void run(row) }, { title: t("action.card"), run: () => openCard(row.id) }];
    if (row.kind === "command") {
      return [
        { title: t("action.run"), run: () => runCommand(row.id) },
        { title: t(isOnHome(row.id) ? "home.removeIcon" : "home.addIcon"), run: () => toggleOnHome(row.id) },
        { title: t("action.hotkey"), run: () => openCard(commands().get(row.id)?.tool.id ?? "") },
        { title: t("action.card"), run: () => openCard(commands().get(row.id)?.tool.id ?? "") },
      ];
    }
    if (row.kind === "place") return [{ title: t("action.open"), run: () => void run(row) }];
    const failed = () => props.notify(t("toast.gone", { name: row.title }), true);
    const control = (title: "app.hide" | "app.quit" | "app.restart" | "app.kill", what: string, shortcut?: string): Action => ({
      title: t(title), shortcut,
      run: async () => {
        props.close();
        if (!(await Shell.controlApp(row.value, what))) props.notify(t(what === "hide" ? "app.cannotHide" : "app.cannotQuit", { name: row.title }), true);
      },
    });
    const actions: Action[] = [
      { title: t("action.open"), run: () => void run(row) },
      {
        title: t("action.reveal"),
        run: async () => {
          props.close();
          if (!(await Shell.reveal(row.value))) failed();
        },
      },
      { title: t("action.copyPath"), run: () => void copy(row.value, t("toast.copiedPath")) },
    ];
    if (row.kind === "app" && isRunning(row.value)) actions.push(control("app.hide", "hide"), control("app.quit", "quit"), control("app.restart", "restart"), control("app.kill", "kill"));
    if (row.kind === "file") {
      if (platform.os === "macos") actions.push({ title: t("action.look"), shortcut: "mod+y", run: () => void (Shell.quickLook(row.value) || failed()) });
      actions.push({
        title: t("action.copyFile"),
        run: async () => {
          props.close();
          if (await Shell.copyFile(row.value)) props.notify(t("toast.copiedFile"));
          else failed();
        },
      });
    }
    return actions;
  };

  const cardActions = (owner: Tool): Action[] => {
    const at = homeCards().findIndex((card) => card.tool.id === owner.id);
    return [
      ...(at > 0 ? [{ title: t("home.cardFirst"), run: () => moveCard(owner.id, 0) }] : []),
      { title: t(homeCards()[at]?.wide ? "home.cardNarrow" : "home.cardWiden"), run: () => widenCard(owner.id) },
      { title: t(onDesktop(owner.id) ? "home.offDesktop" : "home.toDesktop"), run: () => toggleDesktop(owner.id) },
      { title: t("home.cardRemove"), run: () => showCard(owner.id, false) },
    ];
  };

  const openMenu = () => {
    const open = tool();
    if (card()) return;
    if (open) return menu.set(toolActions(open.tool.id, runCommand, openCard));
    const key = chosen();
    if (!key) {
      const row = atHome() ? undefined : rows()[cursor()];
      return row && menu.set(actionsOf(row));
    }
    const target = targetOf(key);
    if (target.kind === "all") return;
    const owner = target.kind === "icon" ? commands().get(target.id)?.tool : toolOf(target.tool);
    if (!owner) return;
    const command = target.kind === "row" ? undefined : commands().get(target.id);
    menu.set([
      ...(command ? actionsOf({ id: command.id, kind: "command", title: command.title, value: "" }) : [{ title: t("action.run"), run: () => act(key) }, { title: t("action.card"), run: () => openCard(owner.id) }]),
      ...(target.kind === "icon" ? [{ title: t("home.moveIcon"), run: () => moving.set(true) }] : cardActions(owner)),
    ]);
  };
  const closeMenu = () => {
    menu.set(null);
    input?.focus();
  };

  const always = { when: "always", scope: "window" } as const;
  const walk = (to: Direction) => {
    const at = chosen();
    if (!moving() || !at) return stop.set(step(homeStops(), at, to));
    const { id } = targetOf(at) as { id: string };
    const { columns } = LOOK[homeStyle()];
    moveIcon(id, homeIcons().indexOf(id) + { left: -1, right: 1, up: -columns, down: columns }[to]);
  };
  const toggleEditing = () => {
    type("");
    editing.set(!editing() && tools().length > 0);
  };
  const openSettings = () => {
    props.close();
    props.openSettings();
  };
  keymap.bind("mod+k", openMenu, always);
  keymap.bind("mod+,", openSettings, always);
  keymap.bind("mod+e", () => atHome() && toggleEditing(), always);
  keymap.bind("escape", back, always);
  bindTool(() => tool()?.tool.id, typing);
  effect(() => {
    if (inside()) return;
    keymap.bind("down", () => (atHome() ? walk("down") : move(1)), { ...always, repeat: true });
    keymap.bind("up", () => (atHome() ? walk("up") : move(-1)), { ...always, repeat: true });
    keymap.bind("enter", () => {
      const at = chosen();
      if (moving()) moving.set(false);
      else if (!atHome()) void run(rows()[cursor()]);
      else if (at) act(at);
    }, always);
    if (platform.os === "macos")
      keymap.bind("mod+y", () => {
        const row = rows()[cursor()];
        if (row?.kind === "file") Shell.quickLook(row.value);
      }, always);
    for (let n = 1; n <= 9; n++) keymap.bind(`mod+${n}`, () => void run(rows()[n - 1]), always);
  });
  effect(() => {
    if (query() !== "" || path().length || inside()) return; // 有字的时候，左右键是移动光标
    keymap.bind("left", () => walk("left"), { ...always, repeat: true });
    keymap.bind("right", () => walk("right"), { ...always, repeat: true });
  });
  let hiddenAt = 0;
  let opened = 0;
  props.handle?.({
    shown() {
      visible.set(true);
      const open = tool();
      const stay = open && (chromeOf(open.tool.id).unsaved || Date.now() - hiddenAt < STAY_MS);
      if (!stay) goTo([]);
      front.set(Shell.frontName() ?? null);
      readRunning();
      forget();
      // 没有工具会用，就不读
      if (!stay && tools().some((tool) => tool.enabled && tool.results && tool.permissions?.some((p) => p.name === "selection.read" && p.decision === "allowed"))) {
        const asked = ++opened;
        void Shell.selectedText().then((text) => {
          if (!text || asked !== opened || !atHome()) return;
          selected.set(text);
          askAnswers(text);
        });
      }
      input?.focus();
    },
    hidden() {
      visible.set(false);
      hiddenAt = Date.now();
      opened++;
      forget();
      menu.set(null);
      commandHeld.set(false);
      editing.set(false);
      if (!tool()) goTo([]);
    },
    showTool(command) {
      goTo([]);
      toolText.set("");
      tool.set(command);
      input?.focus();
    },
    openCard,
    back() {
      goTo([]);
    },
    showing: () => tool()?.id ?? null,
    setQuery: typeInTool,
    key(key) {
      if (key === "escape") back();
      else if (key === "mod+k") openMenu();
      else if (key === "mod+,") openSettings();
    },
  });

  const detail = (row: Row) => {
    if (row.kind === "file") return folder(row.value);
    if (row.kind === "place") return t("files.note");
    if (row.kind === "app" && isRunning(row.value)) return t("kind.running");
    if (row.rates) return t("answer.rates", { date: row.rates });
    if (row.kind === "result") return row.value;
    if (row.kind === "tool") {
      const listed = toolOf(row.id);
      return listed?.enabled ? t("home.commands", { count: seen(listed).length }) : t("tool.off");
    }
    if (row.kind === "offer") {
      const offer = offers().find((one) => one.id === row.id);
      if (!offer) return "";
      return t(isBusy(row.id) ? "market.loading" : offer.update ? "market.update" : offer.installed ? "market.installed" : offer.official ? "market.official" : "market.listed");
    }
    if (row.kind !== "command") return t(row.kind === "answer" ? "kind.answer" : "kind.app");
    const owner = commands().get(row.id)?.tool;
    if (editing()) return t(isOnHome(row.id) ? "home.removeIcon" : "home.addIcon");
    return !owner ? "" : owner.enabled ? owner.name : `${owner.name}，${t("tool.off")}`;
  };
  const hint = () => (inMarket() ? t("market.hint") : inFiles() ? t("files.hint") : null) || (editing() && !inside() ? t("home.search") : null) || (tool() && chromeOf(tool()!.tool.id).placeholder) || t("search.hint");
  const status = () => {
    const open = tool();
    if (moving()) return t("home.moving");
    if (card()) return "";
    if (inMarket()) {
      if (offline() && marketTime()) return t("market.stale", { date: new Date(marketTime()).toLocaleDateString() });
      return t("market.promise");
    }
    if (editing() && atHome()) return t("home.editing");
    if (answering()) return t("answers.count", { count: rows().length });
    if (open) return chromeOf(open.tool.id).status ?? open.tool.name;
    if (atHome()) {
      const key = chosen();
      const target = key ? targetOf(key) : undefined;
      return target?.kind === "command" || target?.kind === "icon" ? (commands().get(target.id)?.title ?? "") : updates().length ? t("market.count", { count: updates().length }) : tools().length ? t("home.count", { count: tools().length }) : "";
    }
    if (inFiles() && !searching()) return t(files()?.length === 0 ? "files.none" : "files.recent");
    if (!searching()) return toolOf(listing()!)?.name ?? t("home.all");
    const count = rows().length;
    return count ? t("search.count", { count }) : t("search.none", { text: query().trim() });
  };

  /** 右下角的提示。 */
  const keysHint = () => {
    const open = tool();
    if (card() || (editing() && atHome())) return "";
    if (open) return chromeOf(open.tool.id).actions?.length ? t("search.more") : "";
    if (atHome()) return chosen() && chosen() !== keyOf.all ? t("search.more") : t(tools().length ? "home.keys" : "empty.keys");
    return cursor() >= 0 ? t("search.more") : rows().length ? t("search.keys") : "";
  };

  return (
    <View
      onKeyDown={({ key }) => key === "Meta" && commandHeld.set(true)}
      onKeyUp={({ key }) => key === "Meta" && commandHeld.set(false)}
      style={{ minHeight: menu() ? MENU_HEIGHT + 60 : undefined, width: PANEL_WIDTH, ...glass() }}
    >
      <Texture moving={visible() && atHome()} />
      <View style={{ height: 56, paddingHorizontal: 20, flexDirection: "row", alignItems: "center", gap: 10 }}>
        <If when={!path().length && !inside()}><Symbol name="magnifyingglass" size={17} color={colors().sub} /></If>
        <If when={path().length || inside()}>
          <View
            role="button"
            accessibilityLabel={t("nav.back")}
            onPress={() => goTo(inside() ? [] : path().slice(0, -1))}
            style={{ height: 28, paddingHorizontal: 10, borderRadius: 8, justifyContent: "center", backgroundColor: colors().selected }}
          >
            <Text style={{ fontSize: 13, color: colors().text }}>{t("nav.back")}</Text>
          </View>
        </If>
        <If when={answering()}>
          <Text accessibilityLabel={t("answers.of", { text: selected() ?? "" })} style={{ maxWidth: 180, numberOfLines: 1, fontSize: 13, color: colors().text, backgroundColor: colors().selected, borderRadius: 7, paddingHorizontal: 9, paddingVertical: 5 }}>
            {(selected() ?? "").trim().slice(0, 80)}
          </Text>
        </If>
        <If
          when={typing()}
          else={
            <Text role="header" style={{ numberOfLines: 1, flex: 1, fontSize: 20, color: colors().text }}>
              {card() ? t("card.title") : (chromeOf(tool()?.tool.id ?? "").title ?? tool()?.title ?? "")}
            </Text>
          }
        >
        <Input
          ref={input}
          testID="search"
          autoFocus
          autoCorrect={false}
          autoCapitalize="none"
          submitBehavior="submit"
          accessibilityLabel={hint()}
          placeholder={hint()}
          value={tool() ? toolText() : query()}
          onChange={({ value }) => (tool() ? typeInTool(value) : type(value))}
          style={{ flex: 1, fontSize: 20, color: colors().text, placeholderColor: colors().sub }}
        />
        </If>
        <If when={inMarket()}>
          <Choice
            colors={colors()}
            label={t("market.category")}
            value={category()}
            options={[{ value: "all", title: t("market.all") }, ...(Object.keys(CATEGORIES) as CategoryId[]).filter((id) => offers().some((offer) => offer.category === id)).map((id) => ({ value: id, title: t(`category.${id}`) }))]}
            onChange={(next) => {
              category.set(next as CategoryId | "all");
              cursor.set(-1);
            }}
          />
        </If>
        <If when={listing() === "" && !searching() && !inside()}>
          <Button colors={colors()} title={t("files.title")} onPress={() => goTo([FILES_PAGE])} />
          <Button colors={colors()} title={t("market.open")} onPress={() => openMarket()} />
        </If>
        <If when={!searching() && !inside() ? toolOf(listing() ?? "") : undefined}>
          {(open) => <Button colors={colors()} title={t("action.card")} onPress={() => openCard(open().id)} />}
        </If>
      </View>
      <If when={card()}>{(id) => <Enter><ToolCard tool={id()} gone={() => goTo([])} /></Enter>}</If>
      <Each of={tool() ? [tool()!] : []} key={(c) => c.id}>
        {(command) => <Enter><ToolView tool={command().tool.id} focus={!typing()} /></Enter>}
      </Each>
      <If when={atHome() && pausedTools().length}>
        <View role="group" accessibilityLabel={t("safe.title")} style={{ marginHorizontal: 13, marginBottom: 10, padding: 12, gap: 8, borderRadius: 14, backgroundColor: colors().shore }}>
          <Text style={{ fontSize: 13, color: colors().text }}>{t("safe.title")}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Each of={pausedTools()} key={(id) => id}>
              {(id) => <Button colors={colors()} title={t("safe.start", { name: toolOf(id())?.name ?? "" })} onPress={() => resume(id())} />}
            </Each>
          </View>
        </View>
      </If>
      <If when={atHome() && welcomeStep() === "tips"}><Tips /></If>
      <If when={!inside()}>
      <If
        when={!atHome()}
        else={
          <If when={tools().length} else={<EmptyHome market={() => openMarket()} />}>
            <Enter><Home selected={chosen()} front={front()} editing={editing()} act={act} open={openTool} /></Enter>
          </If>
        }
      >
        <If when={inMarket() && updates().length}>
          <View style={{ marginHorizontal: 13, marginBottom: 10, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 14, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: colors().shore }}>
            <Text style={{ fontSize: 13, color: colors().text }}>{t("market.count", { count: updates().length })}</Text>
            <If when={updates().some((offer) => !offer.extra.length)}>
              <Button colors={colors()} title={t("market.updateAll")} onPress={() => void updateAll().catch((error) => props.notify(reasonOf(error), true))} />
            </If>
          </View>
        </If>
        <If when={!rows().length && !inFiles()}>
          <View style={{ padding: 20, gap: 10, alignItems: "center" }}>
            <If when={inMarket()} else={<Button colors={colors()} title={t("market.findThere", { text: query().trim() })} onPress={() => openMarket(query().trim())} />}>
              <Text style={{ fontSize: 13, color: colors().text }}>{t(offers().length ? "market.empty" : "market.never")}</Text>
              <If when={!offers().length}><Button colors={colors()} title={t("market.retry")} onPress={() => void checkMarket()} /></If>
            </If>
          </View>
        </If>
        <View style={{ flexDirection: "row", paddingBottom: 8 }}>
        <Scroll
          ref={scroller}
          role="listbox"
          accessibilityLabel={t("search.results")}
          onScroll={({ offset }) => (scrolled = offset.y)}
          style={{ flex: 1, height: hasPreview(rows()[cursor()]) ? VISIBLE_ROWS * ROW : Math.min(rows().length, VISIBLE_ROWS) * ROW }}
        >
          <Each of={rows()} key={(row) => row.id}>
            {(row, i) => (
              <View
                role="option"
                accessibilityLabel={row().title}
                accessibilityState={{ selected: cursor() === i() }}
                onPress={() => void run(row())}
                style={{
                  height: ROW, marginHorizontal: 8, paddingHorizontal: 12, borderRadius: 10,
                  flexDirection: "row", alignItems: "center", gap: 12,
                  backgroundColor: cursor() === i() ? colors().selected : "transparent",
                }}
              >
                <RowIcon row={row()} />
                <Text style={{ numberOfLines: 1, flex: row().kind === "offer" ? 0 : 1, color: colors().text,
                    fontSize: row().kind === "answer" ? 19 : 14,
                    fontWeight: row().kind === "answer" ? 600 : 400,
                  }}
                >
                  {row().title}
                </Text>
                <If when={row().kind === "offer"}><Text style={{ numberOfLines: 1, flex: 1, fontSize: 12, color: colors().sub }}>{row().value}</Text></If>
                <Text style={{ numberOfLines: 1, maxWidth: 220, fontSize: 12, color: colors().sub }}>
                  {commandHeld() && i() < 9 ? words(`⌘${i() + 1}`) : detail(row())}
                </Text>
              </View>
            )}
          </Each>
        </Scroll>
        <If when={hasPreview(rows()[cursor()])}><Preview row={rows()[cursor()]!} /></If>
        </View>
      </If>
      </If>
      <View
        style={{
          height: 34, marginTop: "auto", paddingHorizontal: 20, flexDirection: "row", alignItems: "center",
          justifyContent: "space-between", borderTopWidth: 1, borderColor: alpha(colors().text, 0.1),
        }}
      >
        <Text accessibilityLiveRegion="polite" style={{ fontSize: 12, color: colors().sub }}>{status()}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Text style={{ fontSize: 12, color: colors().sub }}>{keysHint()}</Text>
          <If when={atHome() && tools().length}>
            <View role="button" accessibilityLabel={t(editing() ? "home.done" : "home.edit")} onPress={toggleEditing} style={{ height: 28, justifyContent: "center" }}>
              <Text style={{ fontSize: 12, fontWeight: 600, color: colors().text }}>{t(editing() ? "home.done" : "home.edit")}</Text>
            </View>
          </If>
        </View>
      </View>
      <If when={menu()}>{(actions) => <ActionMenu actions={actions()} close={closeMenu} />}</If>
    </View>
  );
}

/** 首次启动的最后一句。 */
function Tips() {
  void loadLoginItem();
  return (
    <View role="group" accessibilityLabel={t("welcome.tips", { keys: keymap.label(shortcut()) })} style={{ marginHorizontal: 13, marginBottom: 10, padding: 12, gap: 12, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: colors().shore }}>
      <Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{t("welcome.tips", { keys: keymap.label(shortcut()) })}</Text>
      <Text style={{ fontSize: 13, color: colors().text }}>{t("settings.login")}</Text>
      <Toggle label={t("settings.login")} on={opensAtLogin()} onChange={(on) => void openAtLogin(on)} />
      <Button colors={colors()} title={t("welcome.ok")} onPress={() => goTo("over")} />
    </View>
  );
}

function EmptyHome(props: { market: () => void }) {
  return (
    <View
      style={{
        height: 220, marginHorizontal: 14, marginBottom: 14, borderRadius: 16, alignItems: "center", justifyContent: "center", gap: 8,
        backgroundColor: colors().land,
      }}
    >
      <Text style={{ fontSize: 20, fontWeight: 600, color: colors().text }}>{t("empty.title")}</Text>
      <Text style={{ fontSize: 13, color: colors().text }}>{t("empty.body")}</Text>
      <If when={!tools().length}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button colors={colors()} title={t("empty.install")} onPress={() => void openInstall(Tools.official())} />
          <Button colors={colors()} title={t("market.open")} onPress={props.market} />
        </View>
      </If>
    </View>
  );
}
