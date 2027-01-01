// 运行工具：发消息给它，收它发来的事，没回应就重启，闲久了就停。
import { Door, Shell, Tools } from "atlas-native";
import { computed, signal } from "nsh";
import { abilityAt, guestName, heard, ownerName } from "./abilities";
import { loadAi } from "./ai";
import { addBars, barOf, dropMenu, giveMenu, runOf, showInBar } from "./bar";
import { onDock } from "./dock";
import { globalKeys, hotkeyProblem, setHotkey } from "./hotkeys";
import { onDue, plan, type Planned, unplan } from "./schedule";
import { covering, type Floats, floats, setFloats } from "./floats";
import { closeNotice, forgetNotices, type Notice, onNoticePress, showNotice, wayOf } from "./notices";
import { ratesForTool } from "./rates";
import { recordUse } from "./search";
import { chooseLook } from "./state";
import type { Bounds } from "nsh";
import { t } from "./text";
import { type BarEntry, type Command, commands, type KnownCommand, type MoreBar, refreshTools, seen, startsItself, toolOf, tools } from "./tools";

/** 工具要 Atlas 画的部分。 */
export interface Chrome {
  /** 要不要搜索框；`null` 是按清单。 */
  search?: boolean | null;
  title?: string;
  placeholder?: string;
  status?: string;
  actions?: { title: string; shortcut?: string }[];
  /** 选中的文字，能转交给别的工具。 */
  text?: string;
  /** 有没保存的内容。 */
  unsaved?: boolean;
  /** 工具里面还有一层，返回要先问它。 */
  inner?: boolean;
  /** 在自己的窗口里：旁边有没有预览，搜索框右边留多宽给工具。 */
  beside?: boolean;
  /** 左右键也归工具，用来在格子里走。 */
  across?: boolean;
  corner?: number;
}

export interface Ask {
  tool: string;
  permission: string;
}

/** 屏幕上的一块地方，左、上、宽、高。 */
export type Box = [number, number, number, number];
/** 在 `area` 里画出格子，让用户拖出一块。 */
export interface GridRequest {
  area: Box;
  columns: number;
  rows: number;
}
export interface Candidate {
  id: number;
  name: string | null;
  title: string;
  icon: string | null;
}
/** 在 `area` 里列出窗口，让用户选一个填进去。 */
export interface AssistRequest {
  area: Box;
  windows: Candidate[];
}
export const toBounds = ([x, y, width, height]: Box): Bounds => ({ origin: { x, y }, size: { width, height } });

export interface QueueState {
  left: number;
  /** 下一条开头的字；不是文字就是空的。 */
  next: string;
  /** 有应用收走了按键，`⌘V` 粘不了下一条。 */
  secure: boolean;
  /** 有粘过的，可以退回来再粘。 */
  back: boolean;
}

/** 面板、提示条这些由界面提供。 */
export interface Screen {
  showTool: (command: KnownCommand) => void;
  openCard: (tool: string) => void;
  /** 工具要用户去接 AI；`manage` 是去看它用的那家还剩多少。 */
  openAi: (tool: string, manage: boolean) => void;
  close: () => void;
  /** 工具里的界面做完了，退回上一层。 */
  back: () => void;
  /** 面板或者工具自己的窗口正显示哪条命令。 */
  showing: () => string | null;
  setQuery: (text: string) => void;
  key: (key: string) => void;
  notify: (text: string, failed?: boolean) => void;
  /** 正在做的事；`null` 是做完了。 */
  progress(text: string | null, cancel?: () => void): void;
  /** 面板没开着时，也要能问权限。 */
  ask: () => void;
  refused: (tool: string, permission: string) => void;
  /** 系统没让 Atlas 控制其他应用，带用户去开。 */
  guide: () => void;
  /** 回答选了哪一块，用占 `area` 的比例写；没选是 `null`。 */
  grid: (request: GridRequest, done: (chosen: Box | null) => void) => void;
  /** 粘贴队列还剩什么；停了是 `null`。 */
  queue: (state: QueueState | null) => void;
  /** 用户在别的应用里选中了文字；`null` 是又按了鼠标。 */
  picked: (text: string | null) => void;
  /** 连按了两下修饰键。 */
  twice: () => void;
  /** 回答选了哪个窗口。 */
  assist: (request: AssistRequest, done: (chosen: number | null) => void) => void;
}

const IDLE_MS = 5 * 60_000;
const ANSWER_MS = 5000;
const CHECK_MS = 60_000;
/** 用户正看着的，停了要马上知道。 */
const WATCH_MS = 5000;
const RESTARTS = 3;
/** 用过以后这么久还算在用：长文章翻完、长录音写完要一会儿。 */
const USING_MS = 10 * 60_000;

let screen: Screen;
let send = (tool: string, name: string, data: unknown) => Tools.send(tool, name, data as never);

/** 接上界面。测试里可以换掉 `send`，看发了什么。 */
export function attach(to: Screen, sender = send): void {
  screen = to;
  send = sender;
}

/** 开着自己的大窗口的工具。 */
const desks = signal<string[]>([]);
const chromes = signal<Record<string, Chrome>>({});
export const chromeOf = (tool: string): Chrome => chromes()[tool] ?? {};
const broken = signal<Record<string, string>>({});
/** 工具为什么停了；没停是 `undefined`。 */
export const brokenReason = (tool: string) => broken()[tool];
/** 连着两次刚启动就崩了，这次没有自动运行的工具。 */
const paused = signal<string[]>([]);
export const pausedTools = () => paused().filter((id) => toolOf(id));
export function resume(id: string): void {
  paused.update((all) => all.filter((x) => x !== id));
  start(id);
}
export const pauseTools = (ids: string[]) => paused.set(ids);
const asking = signal<Ask[]>([]);
export const asks = () => asking();

/** 工具问用户的一个问题。 */
export interface Question {
  tool: string;
  id: number;
  text: string;
  options: string[];
  /** Atlas 自己加的问题，选好了做什么。没有就是答给工具。 */
  then?: (choice: number | null) => void;
}
const asked = signal<Question[]>([]);
export const questions = () => asked();
export function choose(question: Question, choice: number | null): void {
  asked.update((all) => all.filter((q) => q !== question));
  if (question.then) question.then(choice);
  else {
    // 问完再重启、清废纸篓：想了几分钟才点，也算刚用过
    if (choice !== null) invite(question.tool, 1);
    Tools.choose(question.tool, question.id, choice);
  }
}

/** 用户上次运行或装好它是什么时候。工具只有在这之后不久，或者它自己的大窗口正用着，才能主动打扰。 */
const invited = new Map<string, { at: number; for: number }>();
export const invite = (tool: string, minutes: number) => void invited.set(tool, { at: Date.now(), for: minutes * 60_000 });
/** 点图标开着的小窗，和什么时候开的。点了别处它就收起，所以开着就是用户正看着；说得太久的不算。 */
const glances = new Map<string, number>();
const glancing = (tool: string) => Date.now() - (glances.get(tool) ?? 0) < USING_MS;
const welcome = (tool: string) => {
  const last = invited.get(tool);
  if (last !== undefined && Date.now() - last.at < last.for) return true;
  if (glancing(tool) || (desks().includes(tool) && Shell.inFront())) return true;
  return screen.showing()?.startsWith(`${tool}/`) ?? false; // 用户正看着它
};

const waiting = new Map<string, ReturnType<typeof setTimeout>>();
/** 问了还没回答。 */
export const unanswered = (tool: string) => waiting.has(tool);
const lastUsed = new Map<string, number>();
/** 到点叫醒、不是用户在用的，和什么时候叫的。做完就停。 */
const woken = new Map<string, number>();
/** 只有 AI 在用、用户没用的，和上次是什么时候。闲了一样停，但不算用户刚用过。 */
const byAi = new Map<string, number>();
/** 叫醒以后最多做这么久。 */
const WORK_MS = 15 * 60_000;
/** 哪个工具的粘贴队列还没贴完。 */
let queuing: string | null = null;
/** 连着坏了几次，上一次是什么时候。 */
const restarts = new Map<string, { count: number; at: number }>();
const STEADY_MS = 10 * 60_000;

const without = <T,>(all: Record<string, T>, id: string) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id));

const onEscape = {
  escape: (id: string) => send(id, "escape", null),
  stop(id: string) {
    // 不自动重启：重启了又会盖上来
    stopTool(id);
    broken.update((all) => ({ ...all, [id]: "escaped" }));
    screen.notify(t("tool.escapedNote", { tool: toolOf(id)?.name ?? id }));
  },
};
/** `resting`：只是暂时没事，定好的时间、卡片里的内容、右键菜单都留着，点了会再启动它。 */
export function stopTool(id: string, resting = false): void {
  clearTimeout(waiting.get(id));
  waiting.delete(id);
  lastUsed.delete(id);
  woken.delete(id);
  byAi.delete(id);
  outdated.delete(id);
  chromes.update((all) => without(all, id));
  if (!resting) {
    unplan(id);
    troubles.update((all) => without(all, id));
    widgets.update((all) => without(all, id));
    dropMenu(id);
  }
  asking.update((all) => all.filter((ask) => ask.tool !== id));
  asked.update((all) => all.filter((question) => question.tool !== id));
  desks.update((all) => all.filter((one) => one !== id));
  glances.delete(id);
  setFloats(id, { open: 0, covers: 0 }, onEscape);
  onDock(id, false);
  forgetNotices(id);
  forgetActivities(id);
  listeners.delete(id);
  Tools.stop(id);
}

/** 说的是哪个菜单栏图标，主图标是空的。 */
interface OfBar { which: string }
/** 用户动了它的菜单栏图标：算刚用过，再告诉它。 */
function touched(tool: string, name: string, data: unknown): void {
  invite(tool, 1);
  lastUsed.set(tool, Date.now());
  send(tool, name, data);
}

/** 想知道别的工具做完没有的工具。只说成没成，不说是什么事。 */
const listeners = new Set<string>();
function ring(from: string, failed: boolean): void {
  for (const id of listeners) if (id !== from) send(id, "outcome", { failed });
}

const leaving = new Map<string, () => void>();
/** 停用、删除以前，等它把改过的系统设置还原。最多一分钟，坏了的不等。 */
export function farewell(id: string): Promise<void> {
  const tool = toolOf(id);
  if (!tool?.leave || !tool.enabled || tool.problem || brokenReason(id)) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => leaving.get(id)?.(), 60_000);
    leaving.set(id, () => {
      clearTimeout(timer);
      leaving.delete(id);
      resolve();
    });
    send(id, "leave", null);
  });
}

/** 问它还在不在。到时间没回答，就当它坏了。 */
function expectAnswer(id: string): void {
  if (waiting.has(id)) return;
  send(id, "ping", null);
  waiting.set(id, setTimeout(() => fail(id, "silent"), ANSWER_MS));
}

function fail(id: string, reason: string): void {
  stopTool(id);
  const last = restarts.get(id);
  // 好好运行过一阵的，从头数
  const count = last && Date.now() - last.at < STEADY_MS ? last.count + 1 : 1;
  restarts.set(id, { count, at: Date.now() });
  // 更新以后连着两次起不来，退回上一版
  if (count >= 2 && toolOf(id)?.trial && Tools.rollBack(id)) {
    restarts.delete(id);
    refreshTools();
    screen.notify(t("market.rolledBack", { tool: toolOf(id)!.name }), true);
    if (startsItself(toolOf(id))) start(id);
    return;
  }
  if (startsItself(toolOf(id)) && screen.showing()?.startsWith(`${id}/`) !== true && count <= RESTARTS) return start(id);
  broken.update((all) => ({ ...all, [id]: reason }));
  // 后台的停了，用户自己看不出来
  if (startsItself(toolOf(id))) screen.notify(t("tool.silent", { tool: toolOf(id)!.name }), true);
}

export function start(id: string): void {
  broken.update((all) => without(all, id));
  if (!toolOf(id)?.background) onItsOwn(id);
  send(id, "start", null);
  expectAnswer(id);
}
/** 不是用户叫的：做完就停。用户正用着的不算。 */
function onItsOwn(id: string): void {
  if (toolOf(id)?.background || (lastUsed.has(id) && lastUsed.get(id) !== woken.get(id))) return;
  const now = Date.now();
  lastUsed.set(id, now);
  woken.set(id, now);
}
onDue((id, plan) => {
  if (broken()[id] || paused().includes(id)) return;
  onItsOwn(id);
  send(id, "schedule", { id: plan });
  expectAnswer(id);
});

/** 用户点了"重新启动"。 */
export function restart(id: string): void {
  restarts.delete(id);
  Tools.stop(id);
  start(id);
}

/** `own`：是工具自己开的，它写的文件路径不算用户交来的，不然它写哪里就能读哪里。 */
export function run(id: string, input: Given | null = null, own = false): void {
  const command = commands().get(id);
  if (!command) return;
  const { tool } = command;
  if (!tool.enabled || tool.problem) return screen.openCard(tool.id);
  if (command.mode === "view" && screen.showing() === id && !input) return screen.close();
  recordUse(id);
  invite(tool.id, 1);
  paused.update((all) => all.filter((x) => x !== tool.id));
  broken.update((all) => without(all, tool.id));
  chromes.update((all) => without(all, tool.id));
  if (command.mode === "view") screen.showTool(command);
  else screen.close();
  lastUsed.set(tool.id, Date.now());
  send(tool.id, "run", { command: id.slice(tool.id.length + 1), input, handed: !own });
  expectAnswer(tool.id);
}

/** 打开工具自己的设置。 */
export function configure(id: string): void {
  const tool = toolOf(id);
  if (!tool?.enabled || tool.problem) return screen.openCard(id);
  invite(id, 1);
  screen.close();
  lastUsed.set(id, Date.now());
  send(id, "configure", null);
  expectAnswer(id);
}

/** 打开命令时带过去的。 */
export interface Given {
  text?: string;
  files?: string[];
  /** 在搜索框右边填的，按格子的编号。 */
  args?: Record<string, string>;
  /** 先放进它的搜索框的字。 */
  query?: string;
  /** 打开大窗口的哪一处，由那个工具自己定。 */
  id?: string;
}
export const tell = (tool: string, name: string, data: unknown = null) => send(tool, name, data);

/** 卡片里的一行。 */
export interface WidgetRow {
  id: string;
  title: string;
  note?: string | null;
  icon?: string | null;
  color?: string | null;
  image?: string | null;
}
export interface WidgetContent {
  rows: WidgetRow[];
  note?: string | null;
  empty?: string | null;
}
const widgets = signal<Record<string, WidgetContent>>({});
export const contentOf = (tool: string) => widgets()[tool];

/** 点了卡片里的一行。先收起面板，动作才落在用户原来的应用上。 */
export function pickRow(tool: string, row: string): void {
  invite(tool, 1);
  screen.close();
  lastUsed.set(tool, Date.now());
  send(tool, "widget", { id: row });
  expectAnswer(tool);
}

/** 选中的文字算出来的一条。 */
export interface Answer {
  tool: string;
  index: number;
  title: string;
  note?: string | null;
  color?: string | null;
}
const MOST_ANSWERS = 6;
let round = 0;
const answered = signal<Record<string, Answer[]>>({});
/** 每个工具先各出一条，再出第二条，谁都不占满。 */
export const answers = computed(() => {
  const all = tools().flatMap((tool) => (answered()[tool.id] ? [answered()[tool.id]!] : []));
  const longest = Math.max(0, ...all.map((rows) => rows.length));
  return Array.from({ length: longest }, (_, i) => all.flatMap((rows) => rows[i] ?? [])).flat().slice(0, MOST_ANSWERS);
});
/** 拿选中的文字去问工具；`null` 是不问了。 */
export function askAnswers(text: string | null): void {
  round++;
  answered.set({});
  if (text === null) return;
  for (const id of Tools.matching(text)) {
    if (broken()[id] || paused().includes(id)) continue;
    lastUsed.set(id, Date.now());
    send(id, "result", { n: round, text });
  }
}
export function pickAnswer({ tool, index }: Answer): void {
  invite(tool, 1);
  screen.close();
  send(tool, "pick", { n: round, index });
}

/** 工具正在忙的一件事：计时、录制、传输、有谁在等用户。刘海岛这类工具拿去显示。 */
export interface Activity {
  id: string;
  title: string;
  note?: string;
  /** 0 到 1。 */
  progress?: number;
  /** 到什么时候，毫秒。写了就倒着数。 */
  until?: number;
  /** 从什么时候开始，毫秒。写了就正着数。 */
  since?: number;
  /** 在等用户。 */
  waiting?: boolean;
  /** 点了打开哪条命令。 */
  command?: string;
  input?: { text?: string; id?: string };
  /** 小图，例如封面。 */
  image?: string;
  /** 不重要的，例如在放的歌：主程序自己不列，只给刘海岛这类工具。 */
  quiet?: boolean;
  /** 按了交回给这个工具。 */
  buttons?: { id: string; title: string; symbol?: string }[];
}
/** 图会原样转给每个在看的工具，所以只收内嵌的小图；按钮最多三个。 */
const tidyActivity = ({ image, buttons, ...rest }: Activity): Activity => ({
  ...rest,
  ...(typeof image === "string" && image.startsWith("data:image/") && image.length < 200_000 ? { image } : {}),
  ...(Array.isArray(buttons) && buttons.length ? { buttons: buttons.filter((b) => b?.id && b.title).slice(0, 3).map((b) => ({ id: String(b.id), title: String(b.title), ...(b.symbol ? { symbol: String(b.symbol) } : {}) })) } : {}),
});
/** `asked`：用户开的头。做完那一刻算他刚用过，录完屏才能接着打开编辑器。 */
const activities = signal<(Activity & { tool: string; name: string; asked: boolean })[]>([]);
/** 工具正在忙的事，菜单栏和主界面拿去显示。 */
export const working = () => activities().filter((one) => !one.quiet);
const watchers = new Set<string>();
const shareActivities = () => watchers.forEach((id) => send(id, "activities", activities()));
function setActivity(tool: string, next: Activity): void {
  const rest = activities().filter((a) => a.tool !== tool || a.id !== next.id);
  const old = activities().find((a) => a.tool === tool && a.id === next.id);
  if (!next.title && !old) return;
  if (!next.title && old?.asked) invite(tool, 1);
  activities.set(next.title ? [...rest, { ...next, tool, name: toolOf(tool)?.name ?? tool, asked: old ? old.asked : welcome(tool) }].slice(-20) : rest);
  shareActivities();
}
/** 快的一下就做完了，不闪一下。 */
const BUSY_MS = 800;
const helping = new Map<number, ReturnType<typeof setTimeout>>();
/** AI 正在用一项能力。没写工具的是做完了。不算用户开的头。 */
function setHelping({ mark, who, guest, tool, ability }: { mark: number; who?: string; guest?: string; tool?: string; ability?: string }): void {
  clearTimeout(helping.get(mark));
  helping.delete(mark);
  const id = `ai ${mark}`;
  if (tool) {
    const since = Date.now();
    helping.set(mark, setTimeout(() => {
      activities.update((all) => [...all, { id, title: t("door.busy", { guest: guestName(who, guest), what: abilityAt(tool, ability ?? "")?.title ?? ownerName(tool) }), since, tool, name: ownerName(tool), asked: false }].slice(-20));
      shareActivities();
    }, BUSY_MS));
  } else if (activities().some((one) => one.id === id)) {
    activities.update((all) => all.filter((one) => one.id !== id));
    shareActivities();
  }
}
function forgetActivities(tool: string): void {
  watchers.delete(tool);
  const rest = activities().filter((a) => a.tool !== tool);
  if (rest.length === activities().length) return;
  activities.set(rest);
  shareActivities();
}

/** 工具自己说的、现在用不了的地方。 */
const troubles = signal<Record<string, string>>({});
export const troubleOf = (tool: string) => troubles()[tool];

/** 暂停了记录的工具，菜单栏图标跟着变。 */
const quiet = signal<string[]>([]);
export const pausedIds = () => quiet();
export const pausedNames = () => quiet().map((id) => toolOf(id)?.name ?? id);

/** 能接收这段文字的命令，不算它自己的。 */
export const takers = (from: string) =>
  tools().filter((tool) => tool.enabled && tool.id !== from).flatMap((tool) => tool.commands.filter((c) => c.accepts?.includes("text")));

/** 装着、开着、说了愿意接东西的命令，别的工具才能打开。 */
const takes = (id: string) => {
  const found = commands().get(id);
  return Boolean(found?.accepts?.some((one) => one !== "search") && toolOf(id.split("/")[0]!)?.enabled);
};

/** 用户答应或拒绝了。 */
export function decide(ask: Ask, allow: boolean): void {
  const wasAsked = asking().some((a) => a.tool === ask.tool && a.permission === ask.permission);
  Tools.grant(ask.tool, ask.permission, allow);
  asking.update((all) => all.filter((a) => a.tool !== ask.tool || a.permission !== ask.permission));
  refreshTools();
  // 后台工具开始时登记的事，收回以后要停，后来才允许的要重新登记
  const tool = toolOf(ask.tool);
  if (startsItself(tool) && tool.enabled && !(allow && wasAsked)) restart(tool.id);
  else if (ask.permission === "schedule") unplan(ask.tool);
}

/** 收到工具发来的一件事。 */
export function receive({ tool, name, data }: { tool: string; name: string; data: unknown }): void {
  // 不是工具发来的：外面的 AI 要做什么
  if (!tool) {
    if (name === "doorBusy") setHelping(data as Parameters<typeof setHelping>[0]);
    else heard(name, data);
    return;
  }
  const showing = screen.showing()?.startsWith(`${tool}/`) ?? false;
  switch (name) {
    case "left":
      return leaving.get(tool)?.();
    case "ready":
    case "alive":
      clearTimeout(waiting.get(tool));
      waiting.delete(tool);
      if (toolOf(tool)?.trial) {
        Tools.proven(tool);
        refreshTools();
      }
      return;
    case "set": {
      const { query, ...chrome } = data as Chrome & { query?: string };
      if (query !== undefined && showing) screen.setQuery(query);
      chromes.update((all) => ({ ...all, [tool]: { ...all[tool], ...chrome } }));
      return;
    }
    case "widget":
      widgets.update((all) => ({ ...all, [tool]: data as WidgetContent }));
      return;
    case "results": {
      const { n, rows } = data as { n: number; rows: Omit<Answer, "tool" | "index">[] };
      if (n === round) answered.update((all) => ({ ...all, [tool]: rows.map((row, index) => ({ ...row, tool, index })) }));
      return;
    }
    case "address": {
      const { request, url, only } = data as { request: number; url: string; only?: "net" };
      const host = Tools.hostOf(String(url));
      const answer = (yes: boolean) => Tools.choose(tool, request, yes);
      if (!host || !welcome(tool) || asked().some((q) => q.tool === tool)) return answer(false);
      asked.update((all) => [...all, {
        tool, id: request, text: t("ask.address", { tool: toolOf(tool)?.name ?? tool, host }), options: [t("ask.allow"), t("ask.deny")],
        then(choice) {
          if (choice === 0) Tools.addHost(tool, host);
          answer(choice === 0);
          // 工具自己用 `fetch` 能连哪些主机是启动时定的。先让工具收到回答，再重新启动；替它连的每次现查，不用重开
          if (choice === 0 && only !== "net") setTimeout(() => {
            const shown = screen.showing();
            if (startsItself(toolOf(tool))) restart(tool);
            else stopTool(tool);
            if (shown?.startsWith(`${tool}/`)) run(shown, {}); // 正看着的那一页接着看
          }, 300);
        },
      }]);
      return screen.ask();
    }
    case "window": {
      // 它自己的大窗口开着，引擎就不能停
      const { open = false, bar } = (data ?? {}) as { open?: boolean; bar?: boolean };
      if (bar) {
        // 用户刚点过图标才认，工具不能自己说开着
        if (!open) glances.delete(tool);
        else if (welcome(tool)) glances.set(tool, Date.now());
        return;
      }
      desks.update((all) => (open ? [...new Set([...all, tool])] : all.filter((id) => id !== tool)));
      lastUsed.set(tool, Date.now());
      return onDock(tool, open);
    }
    case "plan":
      return plan(tool, data as Planned);
    case "planDone":
      if (woken.has(tool) && woken.get(tool) === lastUsed.get(tool) && !inUse(tool) && !activities().some((a) => a.tool === tool)) stopTool(tool, true);
      return;
    case "floats":
      return setFloats(tool, data as Floats, onEscape);
    case "look":
      return chooseLook(tool, String((data as { id: string }).id));
    case "settings":
      return refreshTools();
    case "card":
      if (welcome(tool)) screen.openCard(tool);
      return;
    case "close":
      if (showing) (data as { back?: boolean } | null)?.back ? screen.back() : screen.close();
      return;
    case "notice": {
      const { request, ...notice } = data as { request: number } & Notice;
      const name = toolOf(tool)?.name ?? tool;
      ring(tool, false);
      void showNotice(tool, name, notice).then((shown) => {
        // 用户要这样的，或者系统不让发通知，就在屏幕上说一声；关了的、勿扰时不说
        if (!shown && wayOf(tool) !== "off") screen.notify(`${name}：${notice.title}${notice.body ? `，${notice.body}` : ""}`);
        Tools.choose(tool, request, shown);
      });
      return;
    }
    case "can": {
      const { request, commands: wanted } = data as { request: number; commands: string[] };
      return Tools.choose(tool, request, (Array.isArray(wanted) ? wanted : []).filter((id) => takes(id)));
    }
    case "hand": {
      const { request, command, input } = data as { request: number; command: string; input: { text?: string; files?: string[] } };
      const yes = welcome(tool) && takes(command);
      Tools.choose(tool, request, yes);
      if (yes) run(command, { text: input?.text, files: input?.files });
      return;
    }
    case "bar": {
      const command = barOf(toolOf(tool), (data as OfBar).which)?.command;
      if (command) return run(`${tool}/${command}`);
      return touched(tool, "bar", data);
    }
    case "barMenu": {
      const { which, items } = data as OfBar & { items: BarEntry[] };
      return giveMenu(tool, items, which);
    }
    case "barMore":
      return addBars(tool, data as MoreBar[]);
    case "barPlace": {
      // 收起来随时都行，放出来要用户刚用过它
      const { which, on } = data as OfBar & { on: boolean };
      if (barOf(toolOf(tool), which) && (!on || welcome(tool))) showInBar(tool, on, which);
      return;
    }
    case "barDrag": case "barDrop": case "barMiddle":
      return touched(tool, name, data);
    // 滚轮路过也会碰到，不算用户打开过它
    case "barScroll":
      return send(tool, name, data as never);
    case "barItem": {
      const { id, which } = data as OfBar & { id: string };
      if (id === "settings") return configure(tool);
      if (id === "atlas") return screen.openCard(tool);
      if (id === "hide") return showInBar(tool, false, which);
      const picked = runOf(id);
      if (picked) return run(picked.command, picked.text === undefined ? null : { text: picked.text });
      return touched(tool, "barItem", { which, id: id.slice(4) });
    }
    case "commandList": {
      // 要打开界面的不算：自动运行时没有人在看
      const all = tools().filter((one) => one.id !== tool && one.enabled && !one.problem);
      return Tools.choose(tool, (data as { request: number }).request, all.flatMap((one) => one.commands.filter((c) => c.mode !== "view").map((c) => ({ id: `${one.id}/${c.id}`, title: c.title, tool: one.name }))));
    }
    case "commandRun": {
      const { request, command } = data as { request: number; command: string };
      const found = commands().get(command);
      const yes = found !== undefined && found.mode !== "view" && found.tool.id !== tool && found.tool.enabled && !found.tool.problem && !brokenReason(found.tool.id);
      Tools.choose(tool, request, yes);
      if (!yes) return;
      // 不收面板、不记成用户用过：是自动化在跑
      invite(found.tool.id, 1);
      lastUsed.set(found.tool.id, Date.now());
      send(found.tool.id, "run", { command: command.slice(found.tool.id.length + 1), input: null });
      return expectAnswer(found.tool.id);
    }
    case "activity":
      return setActivity(tool, tidyActivity(data as Activity));
    case "outcomes":
      return void listeners.add(tool);
    case "activities":
      watchers.add(tool);
      return send(tool, "activities", activities());
    case "activityPress": {
      const { of, id } = data as { of: string; id: string };
      const found = activities().find((a) => a.tool === of && a.id === id);
      if (found?.command && commands().has(`${of}/${found.command}`)) run(`${of}/${found.command}`, found.input ?? {});
      return;
    }
    case "activityButton": {
      const { of, id, button } = data as { of: string; id: string; button: string };
      const found = activities().find((a) => a.tool === of && a.id === id);
      if (!found?.buttons?.some((b) => b.id === button)) return;
      invite(of, 1); // 用户按的，算他刚用过那个工具
      lastUsed.set(of, Date.now());
      return send(of, "activityButton", { id, button });
    }
    case "unnotice":
      return closeNotice(tool, (data as { id: string }).id);
    case "invited":
      return invite(tool, 1);
    case "open": {
      const { command, input } = data as { command: string; input: { text?: string } | null };
      if (welcome(tool)) run(`${tool}/${command}`, input ?? {}, true);
      return;
    }
    case "key":
      if (showing) screen.key((data as { key: string }).key);
      return;
    case "problem": {
      const { text } = data as { text: string | null };
      troubles.update((all) => (text ? { ...all, [tool]: String(text) } : without(all, tool)));
      return;
    }
    case "paused":
      quiet.update((all) => [...all.filter((id) => id !== tool), ...(data ? [tool] : [])]);
      return;
    case "toast": {
      const { text, failed } = data as { text: string; failed?: boolean };
      ring(tool, Boolean(failed));
      return screen.notify(text, failed);
    }
    case "ask":
      if ((data as Ask).permission === "ai.ask") void loadAi(); // 小窗里要写会发给哪一家
      asking.update((all) => [...all, { tool, permission: (data as Ask).permission }]);
      return screen.ask();
    case "refused":
      if (welcome(tool)) screen.refused(tool, (data as Ask).permission);
      return;
    case "system":
      if (welcome(tool)) screen.guide();
      return;
    case "command":
    case "uncommand": {
      const { request, ...command } = data as Command & { request: number };
      // 只有用户刚用过它，它才能加命令
      let done = welcome(tool);
      if (done) {
        try {
          if (name === "command") Tools.saveCommand(tool, command as never);
          else Tools.deleteCommand(tool, command.id);
          refreshTools();
        } catch (error) {
          console.warn(String(error));
          done = false;
        }
      }
      return Tools.choose(tool, request, done);
    }
    case "hotkeys": {
      const { request, keys } = data as { request: number; keys: Record<string, string> };
      const known = Object.entries(keys ?? {}).filter(([id]) => commands().has(`${tool}/${id}`));
      const answer = (yes: boolean) => Tools.choose(tool, request, yes);
      if (!welcome(tool) || !known.length || asked().some((q) => q.tool === tool)) return answer(false);
      asked.update((all) => [...all, {
        tool, id: request, text: t("ask.hotkeys", { count: known.length }), options: [t("ask.allow"), t("ask.deny")],
        then(choice) {
          if (choice === 0) {
            for (const [id, wanted] of known) Tools.setHotkey(tool, id, String(wanted));
            refreshTools();
          }
          answer(choice === 0);
        },
      }]);
      return screen.ask();
    }
    case "rates":
      return void ratesForTool().then((found) => Tools.choose(tool, (data as { request: number }).request, found));
    case "hotkeyList": {
      const own = toolOf(tool);
      return Tools.choose(tool, (data as { request: number }).request, (own ? seen(own) : []).map((c) => ({ id: c.id.slice(tool.length + 1), title: c.title, keys: c.hotkey ?? "", problem: hotkeyProblem(c.id) ?? null })));
    }
    case "hotkey": {
      // 用户在工具自己的界面里录的。官方的直接换，别人写的先问一句，免得它自己偷偷占键
      const { request, id, keys } = data as { request: number; id: string; keys: string };
      const answer = (yes: boolean) => Tools.choose(tool, request, yes);
      const command = `${tool}/${id}`;
      if (!welcome(tool) || !commands().has(command) || typeof keys !== "string" || (keys && !globalKeys(keys)) || asked().some((q) => q.tool === tool)) return answer(false);
      if (toolOf(tool)?.source === "official") {
        setHotkey(command, keys);
        return answer(true);
      }
      asked.update((all) => [...all, {
        tool, id: request, text: t("ask.hotkeys", { count: 1 }), options: [t("ask.allow"), t("ask.deny")],
        then(choice) {
          if (choice === 0) setHotkey(command, keys);
          answer(choice === 0);
        },
      }]);
      return screen.ask();
    }
    case "serving": {
      // 替 AI 做事：引擎开着，但不算用户在用它
      const now = Date.now();
      if (!lastUsed.has(tool) || lastUsed.get(tool) === byAi.get(tool)) {
        lastUsed.set(tool, now);
        byAi.set(tool, now);
      }
      return expectAnswer(tool);
    }
    case "abilitySet": {
      // 工具把用户自己的东西变成能力，例如一条脚本。只有用户刚用过它才行，加了也还是关着的
      const { request, abilities } = data as { request: number; abilities: unknown[] };
      const answer = (yes: boolean) => Tools.choose(tool, request, yes);
      if (!welcome(tool) || !Array.isArray(abilities)) return answer(false);
      return void Door.setMore(tool, abilities as never).then(() => { refreshTools(); answer(true); }, (error: unknown) => { console.warn(String(error)); answer(false); });
    }
    case "using":
      // 问 AI 要花用户的额度：正看着它，或者刚用过不久
      return Tools.choose(tool, (data as { request: number }).request, welcome(tool) || desks().includes(tool) || (lastUsed.get(tool) !== byAi.get(tool) && Date.now() - (lastUsed.get(tool) ?? 0) < USING_MS));
    case "aiPage":
      if (welcome(tool)) screen.openAi(tool, (data as { manage?: boolean } | null)?.manage === true);
      return;
    case "welcome":
      return Tools.choose(tool, (data as { request: number }).request, welcome(tool));
    case "progress": {
      const { text, cancel } = data as { text: string | null; cancel?: boolean };
      if (text === null) return screen.progress(null);
      return welcome(tool) ? screen.progress(String(text), cancel ? () => send(tool, "cancel", null) : undefined) : undefined;
    }
    case "pick":
      return screen.picked((data as { text: string }).text);
    case "twice":
      return screen.twice();
    case "pickOver":
      return screen.picked(null);
    case "queue":
      queuing = data ? tool : null;
      return screen.queue(data as QueueState | null);
    case "grid":
    case "assist": {
      const { request, ...rest } = data as { request: number } & GridRequest & AssistRequest;
      const answer = (chosen: Box | number | null) => Tools.choose(tool, request, chosen);
      if (!welcome(tool)) return answer(null);
      return name === "grid" ? screen.grid(rest, answer) : screen.assist(rest, answer);
    }
    case "question": {
      const { request: id, text, options } = data as { request: number; text: string; options: string[] };
      const question: Question = { tool, id, text: String(text), options: (Array.isArray(options) ? options : []).map(String).slice(0, 4) };
      // 一次只问一个，不是用户叫来的就不问
      if (!welcome(tool) || !question.options.length || asked().some((q) => q.tool === tool)) return choose(question, null);
      asked.update((all) => [...all, question]);
      return screen.ask();
    }
    case "failed":
      return fail(tool, (data as { reason: string }).reason);
  }
}

/** 换语言以前就开着的工具。有些字是工具启动时就定下的，要重开才换。 */
const outdated = new Set<string>();
/** 换了语言：闲着的马上重开，正忙的（例如在录屏）等它忙完。 */
export function relearn(): void {
  for (const id of lastUsed.keys()) outdated.add(id);
  for (const tool of tools()) if (startsItself(tool) && tool.enabled && !tool.problem && !broken()[tool.id] && !paused().includes(tool.id)) outdated.add(tool.id);
  setTimeout(renew, 1000); // 等新的语言先交给 Rust
}
const inUse = (id: string) => asking().some((a) => a.tool === id) || screen.showing()?.startsWith(`${id}/`) || chromeOf(id).unsaved || glancing(id) || desks().includes(id) || floats(id) > 0 || Tools.hasProgram(id);
export function renew(): void {
  for (const id of outdated) {
    const tool = toolOf(id);
    if (tool?.enabled && (inUse(id) || queuing === id || waiting.has(id) || asked().some((q) => q.tool === id) || activities().some((a) => a.tool === id) || Date.now() - (lastUsed.get(id) ?? 0) < CHECK_MS)) continue;
    outdated.delete(id);
    stopTool(id);
    if (startsItself(tool) && tool.enabled && !tool.problem && !broken()[id]) start(id);
  }
}

/** 每分钟：后台的问一声，不用的停掉。 */
function check(): void {
  renew();
  for (const tool of tools()) {
    if (tool.background && tool.enabled && !tool.problem && !broken()[tool.id] && !paused().includes(tool.id)) expectAnswer(tool.id);
  }
  for (const [id, at] of lastUsed) {
    if (!toolOf(id)?.background && !inUse(id) && Date.now() - at > (woken.get(id) === at ? WORK_MS : IDLE_MS)) stopTool(id, true);
  }
}

/** 正看着的、开着大窗口的，隔几秒问一声：引擎自己停了不会说。 */
export function watch(): void {
  const shown = screen.showing()?.split("/")[0];
  for (const id of new Set([...desks(), ...covering(), ...(shown ? [shown] : [])])) if (toolOf(id)?.enabled && !broken()[id]) expectAnswer(id);
}

/** 开始收消息，启动后台工具。 */
export async function startAll(): Promise<void> {
  const background = tools().filter((tool) => startsItself(tool) && tool.enabled && !tool.problem).map((tool) => tool.id);
  if (Tools.safeMode()) pauseTools([...new Set([...Tools.lastRunning(), ...background])]);
  else background.forEach(start);
  setTimeout(() => Tools.settled(), 10_000);
  setInterval(check, CHECK_MS);
  setInterval(watch, WATCH_MS);
  onNoticePress((tool, { command, input }) => {
    invite(tool, 1);
    if (command) run(`${tool}/${command}`, input ?? {});
  });
  for (;;) {
    const event = await Tools.next();
    try {
      receive(event);
    } catch (error) {
      console.error(`${event.tool} 的 ${event.name} 没处理好：`, error);
    }
  }
}
