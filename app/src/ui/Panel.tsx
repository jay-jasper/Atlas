import { cleanup, createMotion, type JSX, Clipboard, computed, effect, keymap, platform, Scroll, type ScrollRef, openUrl, signal, Text, View } from "nsh";
import type { InputRef } from "nsh";
import { Shell, Tools } from "atlas-native";
import { openInstall } from "./Install";
import { Input } from "nsh/base";
import { t, words } from "../text";
import { type Direction, keyOf, LOOK, step, stops, targetOf } from "../home";
import { checkMarket, during, fetchOffer, findOffers, isBusy, marketTime, type Offer, type Order, offers, offline, reasonOf, updateAll, updates } from "../market";
import { CATEGORIES, type CategoryId } from "../categories";
import { answers, askAnswers, chromeOf, type Given, pausedTools, pickAnswer, pickRow, resume, tell } from "../runner";
import { chainOf } from "../chains";
import { goesTo, goOf, goRow, goRows, searchWeb, toggleGo } from "../elsewhere";
import { settingAt, switchOf } from "../find";
import { pref, type Source } from "../prefs";
import { createSearch, FILES_PAGE, type FileSort, findFiles, hide, isPinned, isRunning, learnPick, past, readRunning, recentFiles, recordUse, remember, type Row, searches, togglePin, usedCount } from "../search";
import { colors, glass, fontOf, Skinned, skinOf } from "../state";
import { isPath } from "../spot";
import { alpha } from "../theme";
import { commands, homeCards, homeIcons, homeStyle, isOnHome, type KnownCommand, moveCard, moveIcon, seen, showCard, type Tool, toggleOnHome, toolOf, tools, widenCard } from "../tools";
import { type Action, ActionMenu, MENU_HEIGHT } from "./ActionMenu";
import { Arguments } from "./Arguments";
import { onDesktop, toggleDesktop } from "./Desktop";
import { cardShapes, Home } from "./Home";
import { hasPreview, Preview } from "./Preview";
import { AliasEdit, KeyEdit } from "./Quick";
import type { Page } from "../find";
import { RowIcon } from "./RowIcon";
import { ToolCard } from "./ToolCard";
import { Texture } from "./Texture";
import { bindTool, toolActions } from "./toolKeys";
import { ToolView } from "./ToolView";
import { Button, Choice, Dark, Symbol } from "./parts";
import { barFont, barHeight, barWidth, plain } from "../launcher";
import { learn } from "../welcome";

export const PANEL_WIDTH = 800;
/** 一行多高。字放大了，行也跟着高。 */
const DENSITY = { tight: 32, usual: 40, roomy: 50 };
const rowHeight = () => Math.round(DENSITY[pref("density")] * Math.max(1, pref("size")));
const shownRows = () => pref("rows");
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

/** 收起来多久以内，再打开还在原来的工具里；用户能改，-1 是一直留着。 */
const stayed = (hiddenAt: number) => pref("home") < 0 || Date.now() - hiddenAt < pref("home") * 1000;

export interface PanelProps {
  /** 关掉面板。 */
  close: () => void;
  /** 面板关了以后，在屏幕下方说一句话。 */
  notify: (text: string, failed?: boolean) => void;
  /** 打开设置，能直接到某一页的某一项。 */
  openSettings: (page?: Page, key?: string) => void;
  /** 执行工具的一条命令。 */
  runCommand: (id: string, input?: Given) => void;
  handle?: (panel: PanelHandle) => void;
  /** 该多宽。窗口跟着变，两边才不会空着一块挡住后面的应用。 */
  resize?: (width: number) => void;
}

const folder = (path: string) => path.split("/").at(-2) ?? "";
/** `12 MB` 这样的大小。 */
const sizeOf = (bytes: number) => {
  const step = Math.min(3, Math.floor(Math.log10(Math.max(bytes, 1)) / 3));
  const n = bytes / 1000 ** step;
  return `${n < 10 && step ? n.toFixed(1) : Math.round(n)} ${["B", "KB", "MB", "GB"][step]}`;
};
const dayOf = (seconds: number) => {
  const [at, now] = [new Date(seconds * 1000), new Date()];
  return at.toLocaleDateString(undefined, at.getFullYear() === now.getFullYear() ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" });
};

/** 换一层时淡入。系统设了减弱动态效果，motion 会自己直接到位。 */
function Enter(props: { children?: JSX.Element }) {
  const motion = createMotion({ enter: "fadeIn", duration: pref("motion") ? 150 : 0 });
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
  /** 只有搜索框时，按 ↓ 临时展开首页，收起来就复原。 */
  const unfolded = signal(false);
  /** 用户正在用的应用。 */
  const front = signal<string | null>(null);
  const commandHeld = signal(false);
  /** 面板开着没有。 */
  const visible = signal(false);
  /** 打开面板时，用户在别的应用里选中的文字。 */
  const selected = signal<string | null>(null);
  /** 打开时手上拿着的：选中的文字，或者访达里选中的文件。运行能接它的命令时带过去。 */
  const holding = signal<{ text?: string; files?: string[] } | null>(null);
  /** 正列着能处理它的命令。 */
  const handing = signal(false);
  const takes = (id: string) => {
    const held = holding();
    const command = commands().get(id);
    return Boolean(held && command?.tool.enabled && !command.tool.problem && command.accepts?.includes(held.files ? "files" : "text"));
  };
  const takers = computed(() => (holding() ? [...commands().values()].filter((c) => takes(c.id)).sort((a, b) => usedCount(b.id) - usedCount(a.id)) : []));
  const forget = () => {
    holding.set(null);
    handing.set(false);
    if (selected() === null) return;
    selected.set(null);
    askAnswers(null);
  };
  const answering = () => selected() !== null && answers().length > 0 && !handing() && !searching() && !path().length && !inside();
  const found = createSearch(query, (row) => takes(row.id));
  const searching = () => query().trim() !== "";
  /** "文件"那一页：空着是最近打开的，打字只找文件。 */
  const inFiles = () => listing() === FILES_PAGE && !inside();
  const files = signal<Row[] | null>(null);
  const sort = signal<FileSort>("");
  effect(() => {
    if (!inFiles()) return;
    const text = query().trim();
    let current = true;
    const by = sort();
    const timer = setTimeout(() => {
      void (text ? findFiles(text, by) : recentFiles()).then((rows) => {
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
    if (id === MARKET) return findOffers(query(), category(), order()).map((offer) => ({ id: offer.id, kind: "offer" as const, title: offer.name, value: offer.summary }));
    if (id === FILES_PAGE) return files() ?? [];
    if (handing() && !searching()) return takers().map((c) => ({ id: c.id, kind: "command" as const, title: c.title, value: "" }));
    if (searching() || id === undefined) {
      if (editing()) return found().filter((row) => row.kind === "command");
      // 什么都没搜到，给几个去处；网页搜索能设成一直排在最后
      if (!found().length) return searching() && !isPath(query().trim()) ? goRows() : [];
      return searches("web" satisfies Source) ? [...found(), goRow("web")] : found();
    }
    const wanted = toolOf(id);
    if (wanted) return seen(wanted).map((c) => ({ id: c.id, kind: "command" as const, title: c.title, value: "" }));
    // 停用的排在最后
    return [...tools()].sort((a, b) => Number(b.enabled) - Number(a.enabled)).map((tool) => ({ id: tool.id, kind: "tool" as const, title: tool.name, value: "" }));
  });
  const inMarket = () => listing() === MARKET && !inside();
  const category = signal<CategoryId | "all">("all");
  const order = signal<Order>("official");
  const inside = () => tool() !== null || card() !== null;
  const atHome = () => !searching() && !path().length && !inside() && !answering() && !handing();
  /** 只显示搜索框。一个工具都没有时照样说能做什么。 */
  const folded = () => atHome() && plain() && !unfolded() && tools().length > 0;
  /** 只有搜索框，或者从它搜出来的结果：窄一点。进了工具、市场或展开首页就用全宽。 */
  const slim = () => plain() && !unfolded() && !path().length && !inside();
  const width = computed(() => (slim() ? barWidth() : PANEL_WIDTH));
  effect(() => props.resize?.(width()));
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
  /** 选中的命令能先填几格，就在搜索框右边填。 */
  const asking = computed(() => {
    const row = rows()[cursor()];
    const found = row?.kind === "command" && !editing() && !atHome() && !inside() ? commands().get(row.id) : undefined;
    return found?.arguments?.length && found.tool.enabled ? found : undefined;
  });
  /** 填了什么，和是给哪条命令填的。换了命令就不算。 */
  const typed = signal<{ of?: string; values: Record<string, string> }>({ values: {} });
  const given = () => (typed().of === asked() ? typed().values : {});
  /** 光标在格子里。 */
  let filling = false;
  const asked = computed(() => asking()?.id);
  effect(() => {
    asked();
    if (filling) input?.focus();
    filling = false;
  });
  /** 填了的，没填就是空的。 */
  const filled = (): Given | undefined => {
    const all = (asking()?.arguments ?? []).map((one): [string, string] => [one.id, given()[one.id]?.trim() || (one.options[0]?.value ?? "")]).filter(([, value]) => value);
    return all.length ? { args: Object.fromEntries(all) } : undefined;
  };

  /** 正在翻第几条上次搜的；-1 是没在翻。 */
  let recalled = -1;
  const recall = (by: number) => {
    const at = recalled + by;
    const text = past()[at];
    if (text === undefined) return at < 0 && recalled >= 0 ? type("") : undefined;
    type(text);
    recalled = at;
  };
  const type = (text: string) => {
    recalled = -1;
    query.set(text);
    if (text.trim()) learn("search");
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
    const row = rowHeight();
    const top = next * row;
    const height = shownRows() * row;
    const to = top < scrolled ? top : top + row > scrolled + height ? top + row - height : scrolled;
    if (to !== scrolled) scroller?.scrollTo({ y: (scrolled = to), animated: false });
  };

  const goTo = (to: string[]) => {
    type("");
    files.set(null);
    handing.set(false);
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
    if (filling) input?.focus();
    else if (moving()) moving.set(false);
    else if (pref("escape") === "close" && !(open && chromeOf(open.tool.id).unsaved) && !editing()) props.close();
    else if (card()) goTo([]);
    else if (open && toolText()) typeInTool("");
    else if (open && chromeOf(open.tool.id).inner) tell(open.tool.id, "back");
    else if (open) goTo([]);
    else if (query()) type("");
    else if (path().length) goTo(path().slice(0, -1));
    else if (editing()) editing.set(false);
    else if (handing()) { handing.set(false); cursor.set(-1); }
    else if (answering()) forget();
    else props.close();
  };

  const runCommand = (id: string, input?: Given) => {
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
  const homeStops = () => (folded() ? [] : stops(homeStyle(), cardShapes(), homeIcons()));
  /** 选中的还在不在；卡片的内容可能刚换过。 */
  const chosen = () => (atHome() && homeStops().some((s) => s.key === stop()) ? stop() : null);

  /** 手上拿着的，这条命令接得了就带上。 */
  const withHeld = (id: string, input?: Given): Given | undefined => (takes(id) ? { ...holding()!, ...input } : input);
  const flip = async (row: Row) => {
    const one = switchOf(settingAt(row.id).key)!;
    if ((await one.set(!one.on())) === false) props.notify(t("settings.loginRefused"), true);
  };
  const goElsewhere = async (id: string) => {
    const text = query().trim();
    if (id === "market") return openMarket(text);
    if (id === "files") {
      goTo([FILES_PAGE]);
      return type(text);
    }
    if (id !== "web") return runCommand(id, { text });
    props.close();
    await searchWeb(text);
  };
  const run = async (row: Row | undefined) => {
    if (!row) return;
    if (!editing()) {
      if (["command", "app", "file", "place", "chain", "setting"].includes(row.kind)) learnPick(query(), row.id);
      if (searching() && !inFiles() && !inMarket()) remember(query());
    }
    if (row.kind === "go") return goElsewhere(goOf(row));
    if (row.kind === "setting") {
      const { page, key } = settingAt(row.id);
      if (switchOf(key)) return flip(row);
      props.close();
      return props.openSettings(page, key);
    }
    if (row.kind === "chain") return runCommand(row.id);
    if (row.kind === "tool") return goTo([...path(), row.id]);
    if (row.kind === "place") return goTo([row.id]);
    if (row.kind === "result") return pickAnswer(answers()[Number(row.id)]!);
    if (row.kind === "offer") return void take(offers().find((offer) => offer.id === row.id)!);
    if (row.kind === "command") return editing() ? toggleOnHome(row.id) : runCommand(row.id, withHeld(row.id, asked() === row.id ? filled() : undefined));
    props.close();
    if (row.kind === "link") return void openUrl(row.value);
    if (row.kind === "answer" || row.kind === "color") {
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

  /** 置顶，和以后别显示。搜到的东西都有。 */
  const placing = (row: Row): Action[] => [
    { title: t(isPinned(row.id) ? "action.unpin" : "action.pin"), run: () => togglePin(row.id) },
    { title: t("action.hide"), run: () => { hide(row); props.notify(t("toast.hidden", { name: row.title })); } },
  ];
  const editKeys = (id: string, name: string): Action => ({ title: t("action.hotkey"), edit: (done) => <KeyEdit id={id} name={name} done={done} /> });
  const actionsOf = (row: Row): Action[] => {
    if (row.kind === "go") {
      const id = goOf(row);
      return [{ title: t("action.open"), run: () => void run(row) }, ...(goesTo(id) ? [{ title: t("go.drop"), run: () => toggleGo(id) }] : []), { title: t("go.arrange"), run: () => { props.close(); props.openSettings("launcher", "launcher.elsewhere"); } }];
    }
    if (row.kind === "setting") {
      const { page, key } = settingAt(row.id);
      return [
        ...(switchOf(key) ? [{ title: t(switchOf(key)!.on() ? "action.turnOff" : "action.turnOn"), run: () => void flip(row) }] : []),
        { title: t("action.settings"), run: () => { props.close(); props.openSettings(page, key); } }, ...placing(row),
      ];
    }
    if (row.kind === "chain") return [{ title: t("action.run"), run: () => void run(row) }, editKeys(row.id, row.title), { title: t("chains.edit"), run: () => { props.close(); props.openSettings("chains"); } }, ...placing(row)];
    if (row.kind === "link") return [{ title: t("action.open"), run: () => void run(row) }, { title: t("action.copy"), run: () => void copy(row.value, t("toast.copied", { text: row.value })) }];
    if (row.kind === "answer" || row.kind === "color") return [{ title: t("action.copy"), run: () => void run(row) }];
    if (row.kind === "result") return [{ title: t("action.run"), run: () => void run(row) }, { title: t("action.card"), run: () => openCard(answers()[Number(row.id)]!.tool) }];
    if (row.kind === "tool") return [{ title: t("action.open"), run: () => void run(row) }, { title: t("action.card"), run: () => openCard(row.id) }];
    if (row.kind === "command") {
      return [
        { title: t("action.run"), run: () => void run(row) },
        { title: t(isOnHome(row.id) ? "home.removeIcon" : "home.addIcon"), run: () => toggleOnHome(row.id) },
        editKeys(row.id, row.title),
        { title: t("action.alias"), edit: (done) => <AliasEdit id={row.id} name={row.title} done={done} /> },
        ...(commands().get(row.id)?.accepts?.includes("text") ? [{ title: t(goesTo(row.id) ? "go.drop" : "go.add"), run: () => toggleGo(row.id) }] : []),
        ...placing(row),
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
    if (row.kind === "folder") actions.push({ title: t("action.inside"), shortcut: "tab", run: () => enter(row) });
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
    return [...actions, ...placing(row)];
  };
  /** 在路径里往下走一层。 */
  const enter = (row: Row) => type(`${row.value}/`);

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
  /** 列出能处理手上东西的命令。 */
  const hand = () => {
    if (!takers().length) return false;
    handing.set(true);
    cursor.set(-1);
    return true;
  };
  const walk = (to: Direction) => {
    if (to === "up" && !chosen() && past().length) return recall(1);
    if (folded()) {
      if (to !== "down" || hand()) return;
      learn("home");
      return unfolded.set(true);
    }
    const at = chosen();
    if (!moving() || !at) return stop.set(step(homeStops(), at, to));
    const { id } = targetOf(at) as { id: string };
    const { columns } = LOOK[homeStyle()];
    moveIcon(id, homeIcons().indexOf(id) + { left: -1, right: 1, up: -columns, down: columns }[to]);
  };
  const toggleEditing = () => {
    type("");
    editing.set(!editing() && tools().length > 0);
    unfolded.set(true); // 编辑完先看着，不马上收起
  };
  const openSettings = () => {
    props.close();
    props.openSettings();
  };
  const down = () => (atHome() ? walk("down") : move(1));
  // 翻着上次搜的，在第一条上再按 ↑ 是更早的一条
  const up = () => (atHome() ? walk("up") : recalled >= 0 && cursor() <= 0 ? recall(1) : move(-1));
  keymap.bind("mod+k", openMenu, always);
  keymap.bind("mod+,", openSettings, always);
  keymap.bind("mod+e", () => atHome() && toggleEditing(), always);
  keymap.bind("escape", back, always);
  bindTool(() => tool()?.tool.id, typing);
  effect(() => {
    if (inside()) return;
    keymap.bind("down", down, { ...always, repeat: true });
    keymap.bind("up", up, { ...always, repeat: true });
    const [next, before] = { none: [], emacs: ["ctrl+n", "ctrl+p"], vim: ["ctrl+j", "ctrl+k"] }[pref("moves")];
    if (next) keymap.bind(next, down, { ...always, repeat: true });
    if (before) keymap.bind(before, up, { ...always, repeat: true });
    // 打着路径时，Tab 是进到选中的文件夹里
    const row = isPath(query().trim()) ? rows()[cursor()] : undefined;
    if (row?.kind === "folder") keymap.bind("tab", () => enter(row), always);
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
      const stay = open && (chromeOf(open.tool.id).unsaved || stayed(hiddenAt));
      if (!stay) goTo([]);
      front.set(Shell.frontName() ?? null);
      readRunning();
      forget();
      // 用户关了、也没有工具会用，就不读。读到的只在用户挑了命令以后才给那个工具
      if (!stay && (pref("selection") || tools().some((tool) => tool.enabled && tool.results && tool.permissions?.some((p) => p.name === "selection.read" && p.decision === "allowed")))) {
        const asked = ++opened;
        void Promise.all([Shell.selectedText(), pref("selection") ? Shell.selectedFiles() : []]).then(([text, files]) => {
          if (asked !== opened || !atHome()) return;
          if (files.length) return holding.set({ files });
          if (!text) return;
          if (pref("selection")) holding.set({ text });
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
      unfolded.set(false);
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
    if (row.note) return row.note;
    if (row.kind === "file" && inFiles()) return [row.size === undefined ? "" : sizeOf(row.size), row.changed === undefined ? "" : dayOf(row.changed)].filter(Boolean).join(t("guide.and"));
    if (row.kind === "file" || row.kind === "folder") return folder(row.value);
    if (row.kind === "go") return "";
    if (row.kind === "chain") return t("chains.steps", { count: chainOf(row.id)?.steps.length ?? 0 });
    if (row.kind === "setting") {
      const { page, key } = settingAt(row.id);
      const one = switchOf(key);
      return one ? t(one.on() ? "setting.on" : "setting.off") : key ? t(`main.${page}`) : t("main.settings");
    }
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
  /** 手上拿着什么，写在搜索框左边。 */
  const held = () => {
    const files = holding()?.files;
    if (!files) return (selected() ?? holding()?.text ?? "").trim().slice(0, 80);
    return files.length === 1 ? files[0]!.split("/").at(-1)! : t("hold.files", { count: files.length });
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
    if (handing()) return t("hold.count", { count: rows().length });
    if (answering()) return t("answers.count", { count: rows().length });
    if (open) return chromeOf(open.tool.id).status ?? open.tool.name;
    if (atHome()) {
      const key = chosen();
      const target = key ? targetOf(key) : undefined;
      return target?.kind === "command" || target?.kind === "icon" ? (commands().get(target.id)?.title ?? "") : updates().length ? t("market.count", { count: updates().length }) : tools().length ? t("home.count", { count: tools().length }) : "";
    }
    if (inFiles() && !searching()) return t(files()?.length === 0 ? "files.none" : "files.recent");
    if (!searching()) return toolOf(listing()!)?.name ?? t("home.all");
    const count = rows().filter((row) => row.kind !== "go").length;
    if (!count && rows().length) return ""; // 上面已经说了没搜到
    return count ? t("search.count", { count }) : t("search.none", { text: query().trim() });
  };

  /** 右下角的提示。 */
  const keysHint = () => {
    const open = tool();
    if (card() || (editing() && atHome())) return "";
    if (open) return chromeOf(open.tool.id).actions?.length ? t("search.more") : "";
    if (atHome()) return chosen() && chosen() !== keyOf.all ? t("search.more") : t(tools().length ? "home.keys" : "empty.keys");
    if (asking()) return t("arguments.keys");
    return cursor() >= 0 ? t("search.more") : rows().length ? t("search.keys") : "";
  };

  const previewing = () => pref("preview") && hasPreview(rows()[cursor()]);

  /** 开着工具时，整个面板是那个工具的样子。 */
  const skin = () => skinOf(tool()?.tool.id);
  const colors = () => skin().colors;

  return (
    <Dark.Provider value={() => skin().dark}>
    <Skinned.Provider value={skin}>
    <View
      testID="panel"
      onKeyDown={({ key }) => key === "Meta" && commandHeld.set(true)}
      onKeyUp={({ key }) => key === "Meta" && commandHeld.set(false)}
      style={{ minHeight: menu() ? MENU_HEIGHT + 60 : undefined, width: width(), ...glass(skin()), ...(folded() ? { borderRadius: barHeight() / 2 } : {}) }}
      class={fontOf(skin())}
    >
      <Texture moving={visible() && atHome()} />
      <View testID="bar" desktop={{ windowDrag: true }} style={{ height: barHeight(), paddingHorizontal: 20, flexDirection: "row", alignItems: "center", gap: 10 }}>
        <If when={!path().length && !inside()}><Symbol name="magnifyingglass" size={barFont() - 3} color={colors().sub} /></If>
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
        <If when={(holding() || answering()) && !path().length && !inside()}>
          <Text
            role="button"
            accessibilityLabel={t("answers.of", { text: held() })}
            onPress={() => (handing() ? handing.set(false) : hand())}
            style={{ maxWidth: 180, numberOfLines: 1, fontSize: 13, color: colors().text, backgroundColor: colors().selected, borderRadius: 7, paddingHorizontal: 9, paddingVertical: 5 }}
          >
            {held()}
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
          style={{ flex: 1, fontSize: barFont(), color: colors().text, placeholderColor: colors().sub }}
        />
        </If>
        <Each of={asking() ? [asking()!] : []} key={(command) => command.id}>
          {(command) => <Arguments of={command().arguments!} values={given()} onChange={(id, value) => typed.set({ of: asked(), values: { ...given(), [id]: value } })} onFocus={(on) => (filling = on)} />}
        </Each>
        <If when={inFiles() && searching()}>
          <Choice
            colors={colors()}
            label={t("files.sort")}
            value={sort() || "best"}
            options={[{ value: "best", title: t("files.byName") }, { value: "new", title: t("files.byNew") }, { value: "big", title: t("files.byBig") }]}
            onChange={(next) => sort.set(next === "best" ? "" : (next as FileSort))}
          />
        </If>
        <If when={inMarket()}>
          <Choice
            colors={colors()}
            label={t("market.order")}
            value={order()}
            options={[{ value: "official", title: t("market.byOfficial") }, { value: "added", title: t("market.byAdded") }, { value: "published", title: t("market.byPublished") }]}
            onChange={(next) => {
              order.set(next as Order);
              cursor.set(-1);
            }}
          />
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
      <If when={!inside() && !folded()}>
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
        <If when={!rows().length && inMarket()}>
          <View style={{ padding: 20, gap: 10, alignItems: "center" }}>
            <Text style={{ fontSize: 13, color: colors().text }}>{t(offers().length ? "market.empty" : "market.never")}</Text>
            <If when={!offers().length}><Button colors={colors()} title={t("market.retry")} onPress={() => void checkMarket()} /></If>
          </View>
        </If>
        <If when={rows()[0]?.kind === "go"}>
          <Text role="header" style={{ paddingHorizontal: 20, paddingBottom: 8, fontSize: 12, color: colors().sub }}>{t("go.title", { text: query().trim() })}</Text>
        </If>
        <View style={{ flexDirection: "row", paddingBottom: 8 }}>
        <Scroll
          ref={scroller}
          role="listbox"
          accessibilityLabel={t("search.results")}
          onScroll={({ offset }) => (scrolled = offset.y)}
          style={{ flex: 1, height: previewing() ? shownRows() * rowHeight() : Math.min(rows().length, shownRows()) * rowHeight() }}
        >
          <Each of={rows()} key={(row) => row.id}>
            {(row, i) => (
              <View
                role="option"
                accessibilityLabel={row().title}
                accessibilityState={{ selected: cursor() === i() }}
                onPress={() => void run(row())}
                style={{
                  height: rowHeight(), marginHorizontal: 8, paddingHorizontal: 12, borderRadius: 10,
                  flexDirection: "row", alignItems: "center", gap: 12,
                  backgroundColor: cursor() === i() ? colors().selected : "transparent",
                }}
              >
                <RowIcon row={row()} />
                <Text style={{ numberOfLines: 1, ...(row().kind === "offer" || row().via ? { flexShrink: 0, maxWidth: "60%" } : { flex: 1 }), color: colors().text,
                    fontSize: row().kind === "answer" ? 19 : 14,
                    fontWeight: row().kind === "answer" ? 600 : 400,
                  }}
                >
                  {row().title}
                </Text>
                <If when={row().kind === "offer" ? row().value : row().via}>{(note) => <Text style={{ numberOfLines: 1, flex: 1, fontSize: 12, color: colors().sub }}>{note()}</Text>}</If>
                <If when={(commandHeld() && i() < 9) || pref("side") || row().kind === "setting"}>
                  <Text style={{ numberOfLines: 1, maxWidth: 220, fontSize: 12, color: colors().sub }}>
                    {commandHeld() && i() < 9 ? words(`⌘${i() + 1}`) : detail(row())}
                  </Text>
                </If>
              </View>
            )}
          </Each>
        </Scroll>
        <If when={previewing()}><Preview row={rows()[cursor()]!} /></If>
        </View>
      </If>
      </If>
      <If when={!folded()}>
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
      </If>
      <If when={menu()}>{(actions) => <ActionMenu actions={actions()} close={closeMenu} />}</If>
    </View>
    </Skinned.Provider>
    </Dark.Provider>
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
