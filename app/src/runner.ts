// 运行工具：发消息给它，收它发来的事，没回应就重启，闲久了就停。
import { Tools } from "atlas-native";
import { signal } from "nsh";
import { recordUse } from "./search";
import type { Bounds } from "nsh";
import { t } from "nsh/i18n";
import { type Command, commands, type KnownCommand, refreshTools, toolOf, tools } from "./tools";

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
}

/** 面板、提示条这些由界面提供。 */
export interface Screen {
  showTool: (command: KnownCommand) => void;
  openCard: (tool: string) => void;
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
  /** 回答选了哪个窗口。 */
  assist: (request: AssistRequest, done: (chosen: number | null) => void) => void;
}

const IDLE_MS = 5 * 60_000;
const ANSWER_MS = 5000;
const CHECK_MS = 60_000;
const RESTARTS = 3;

let screen: Screen;
let send = (tool: string, name: string, data: unknown) => Tools.send(tool, name, data as never);

/** 接上界面。测试里可以换掉 `send`，看发了什么。 */
export function attach(to: Screen, sender = send): void {
  screen = to;
  send = sender;
}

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
  else Tools.choose(question.tool, question.id, choice);
}

/** 用户上次运行或装好它是什么时候。工具只有在这之后不久才能主动打扰。 */
const invited = new Map<string, { at: number; for: number }>();
export const invite = (tool: string, minutes: number) => void invited.set(tool, { at: Date.now(), for: minutes * 60_000 });
const welcome = (tool: string) => {
  const last = invited.get(tool);
  if (last !== undefined && Date.now() - last.at < last.for) return true;
  return screen.showing()?.startsWith(`${tool}/`) ?? false; // 用户正看着它
};

const waiting = new Map<string, ReturnType<typeof setTimeout>>();
const lastUsed = new Map<string, number>();
/** 连着坏了几次，上一次是什么时候。 */
const restarts = new Map<string, { count: number; at: number }>();
const STEADY_MS = 10 * 60_000;

const without = <T,>(all: Record<string, T>, id: string) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id));

export function stopTool(id: string): void {
  clearTimeout(waiting.get(id));
  waiting.delete(id);
  lastUsed.delete(id);
  chromes.update((all) => without(all, id));
  troubles.update((all) => without(all, id));
  widgets.update((all) => without(all, id));
  asking.update((all) => all.filter((ask) => ask.tool !== id));
  asked.update((all) => all.filter((question) => question.tool !== id));
  Tools.stop(id);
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
  if (toolOf(id)?.background && screen.showing()?.startsWith(`${id}/`) !== true && count <= RESTARTS) return start(id);
  broken.update((all) => ({ ...all, [id]: reason }));
  // 后台的停了，用户自己看不出来
  if (toolOf(id)?.background) screen.notify(t("tool.silent", { tool: toolOf(id)!.name }), true);
}

export function start(id: string): void {
  broken.update((all) => without(all, id));
  send(id, "start", null);
  expectAnswer(id);
}

/** 用户点了"重新启动"。 */
export function restart(id: string): void {
  restarts.delete(id);
  Tools.stop(id);
  start(id);
}

export function run(id: string, input: { text?: string } | null = null): void {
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
  send(tool.id, "run", { command: id.slice(tool.id.length + 1), input });
  expectAnswer(tool.id);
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

/** 工具自己说的、现在用不了的地方。 */
const troubles = signal<Record<string, string>>({});
export const troubleOf = (tool: string) => troubles()[tool];

/** 暂停了记录的工具，菜单栏图标跟着变。 */
const quiet = signal<string[]>([]);
export const pausedNames = () => quiet().map((id) => toolOf(id)?.name ?? id);

/** 能接收这段文字的命令，不算它自己的。 */
export const takers = (from: string) =>
  tools().filter((tool) => tool.enabled && tool.id !== from).flatMap((tool) => tool.commands.filter((c) => c.accepts?.includes("text")));

/** 用户答应或拒绝了。 */
export function decide(ask: Ask, allow: boolean): void {
  const wasAsked = asking().some((a) => a.tool === ask.tool && a.permission === ask.permission);
  Tools.grant(ask.tool, ask.permission, allow);
  asking.update((all) => all.filter((a) => a.tool !== ask.tool || a.permission !== ask.permission));
  refreshTools();
  // 后台工具开始时登记的事，收回以后要停，后来才允许的要重新登记
  const tool = toolOf(ask.tool);
  if (tool?.background && tool.enabled && !(allow && wasAsked)) restart(tool.id);
}

/** 收到工具发来的一件事。 */
export function receive({ tool, name, data }: { tool: string; name: string; data: unknown }): void {
  const showing = screen.showing()?.startsWith(`${tool}/`) ?? false;
  switch (name) {
    case "ready":
    case "alive":
      clearTimeout(waiting.get(tool));
      waiting.delete(tool);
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
    case "close":
      if (showing) (data as { back?: boolean } | null)?.back ? screen.back() : screen.close();
      return;
    case "invited":
      return invite(tool, 1);
    case "open": {
      const { command, input } = data as { command: string; input: { text?: string } | null };
      if (welcome(tool)) run(`${tool}/${command}`, input ?? {});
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
      return screen.notify(text, failed);
    }
    case "ask":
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
    case "welcome":
      return Tools.choose(tool, (data as { request: number }).request, welcome(tool));
    case "progress": {
      const { text, cancel } = data as { text: string | null; cancel?: boolean };
      if (text === null) return screen.progress(null);
      return welcome(tool) ? screen.progress(String(text), cancel ? () => send(tool, "cancel", null) : undefined) : undefined;
    }
    case "queue":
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

/** 每分钟：后台的问一声，不用的停掉。 */
function check(): void {
  for (const tool of tools()) {
    if (tool.background && tool.enabled && !tool.problem && !broken()[tool.id] && !paused().includes(tool.id)) expectAnswer(tool.id);
  }
  for (const [id, at] of lastUsed) {
    const busy = toolOf(id)?.background || screen.showing()?.startsWith(`${id}/`) || chromeOf(id).unsaved;
    if (!busy && Date.now() - at > IDLE_MS) stopTool(id);
  }
}

/** 开始收消息，启动后台工具。 */
export async function startAll(): Promise<void> {
  const background = tools().filter((tool) => tool.background && tool.enabled && !tool.problem).map((tool) => tool.id);
  if (Tools.safeMode()) pauseTools([...new Set([...Tools.lastRunning(), ...background])]);
  else background.forEach(start);
  setTimeout(() => Tools.settled(), 10_000);
  setInterval(check, CHECK_MS);
  for (;;) {
    const event = await Tools.next();
    try {
      receive(event);
    } catch (error) {
      console.error(`${event.tool} 的 ${event.name} 没处理好：`, error);
    }
  }
}
