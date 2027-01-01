// 工具的能力，和用它们的 AI：谁连着、给它开了哪几项、在等用户点头的几件。准不准由 `atlas-native` 的 `door.rs` 定，这里只管显示和传话。
import { Door } from "atlas-native";
import { signal } from "nsh";
import { chainAbility, chains } from "./chains";
import { t } from "./text";
import { toolOf, tools } from "./tools";

/** 做了会怎样：只看、只新增、改或删、会离开这台电脑。 */
export type Effect = "read" | "add" | "change" | "send";
export interface Field {
  id: string;
  title: string;
  type: "text" | "number" | "switch" | "choice" | "file" | "files" | "list";
  describe: string;
  optional: boolean;
  default?: unknown;
  options: string[];
}
export interface Ability {
  id: string;
  title: string;
  /** 交给 AI 的名字。 */
  name: string;
  /** 交给 AI 的说明，是工具作者写的。 */
  describe: string;
  effect: Effect;
  private: boolean;
  input: Field[];
  output: Record<string, unknown>;
}

/** 用户的“连着做”也能当能力，不属于哪个工具。和 `doing.rs` 的 `CHAINS` 对应。 */
export const CHAINS = "chains";
/** 自己的“AI 对话”，和 `door.rs` 的 `CHAT` 对应。 */
export const CHAT = "chat";
export const abilityAt = (tool: string, id: string): Ability | undefined => (tool === CHAINS ? offered() : toolOf(tool)?.abilities)?.find((one) => one.id === id);
/** `工具/能力` 找回来；工具停用了就没有。 */
export const abilityOf = (key: string) => {
  const [tool = "", id = ""] = key.split("/");
  return tool === CHAINS || toolOf(tool)?.enabled ? abilityAt(tool, id) : undefined;
};
export const ownerName = (tool: string) => (tool === CHAINS ? t("main.chains") : (toolOf(tool)?.name ?? tool));
/** 用户写了说明、能交给 AI 的几条“连着做”。 */
export const offered = () => chains().flatMap((one) => chainAbility(one) ?? []);
/** 按工具分好的全部能力，“连着做”放最后。 */
export const abilityGroups = () => [
  ...tools().filter((tool) => tool.enabled && !tool.problem && tool.abilities?.length).map((tool) => ({ id: tool.id, name: tool.name, tool, all: tool.abilities! })),
  ...(offered().length ? [{ id: CHAINS, name: t("main.chains"), tool: undefined, all: offered() }] : []),
];

export interface Guest {
  id: string;
  name: string;
  /** 签名对得上，确实是它。 */
  known: boolean;
  /** 用户答应它连没有；空的是还没答。 */
  yes: boolean | null;
  live: boolean;
  folders: string[];
  on: string[];
  /** 打开过、更新以后变了的，要用户再看一眼。 */
  changed: string[];
  /** 选过“以后都允许”的。 */
  quiet: string[];
}
export interface DoorState {
  guests: Guest[];
  sessions: { id: number; who: string; name: string; began: number; steps: number }[];
  log: { at: number; who: string; name: string; tool: string; ability: string; ok: boolean }[];
}
const state = signal<DoorState>({ guests: [], sessions: [], log: [] });
export const door = () => state();
/** 自己的“AI 对话”按界面语言写。 */
export const guestName = (who: string | undefined, name: string | undefined) => (who === CHAT ? t("door.chat") : (name ?? "AI"));
export const guestOf = (id: string) => door().guests.find((one) => one.id === id);
/** 哪几个 AI 能用它。 */
export const guestsFor = (key: string) => door().guests.filter((one) => one.yes && one.on.includes(key)).map((one) => one.name);
/** 这个系统上能不能让 AI 连。 */
const here = signal(false);
export const hasDoor = () => here();
/** 看过一次才跟着变，没人看的时候不去读。 */
let watched = false;
let later: ReturnType<typeof setTimeout> | undefined;
export async function loadDoor(): Promise<void> {
  watched = true;
  const next = (await Door.state()) as unknown as DoorState | null;
  if (next?.guests) state.set(next);
}
export async function openDoor(): Promise<void> {
  try {
    here.set((await Door.begin()) === true);
  } catch (error) {
    console.warn(String(error));
  }
}

/** 等用户点头的一件事。`tool` 空着的是“它想用 Atlas”。 */
export interface DoorAsk {
  ask: number;
  who: string;
  guest: string;
  tool: string;
  ability: string;
  input: Record<string, unknown>;
  /** 不在它能用的文件夹里的文件。 */
  files: string[];
  /** 能选“以后都允许”。 */
  quiet: boolean;
  /** 它这次读过哪些私人内容。 */
  read: string[];
  /** 工具说的“是哪一件”。 */
  label: string | null;
}
const waiting = signal<DoorAsk[]>([]);
export const doorAsks = () => waiting();
export type Choice = "yes" | "always" | "no";
export function answerDoor(one: DoorAsk, choice: Choice): void {
  waiting.update((all) => all.filter((it) => it !== one));
  const done = one.tool ? Door.decide(one.ask, choice) : Door.admit(one.who, choice !== "no").then(loadDoor);
  void done.catch((error: unknown) => console.warn(String(error)));
}

/** 一条“连着做”要替 AI 做，或者不要了；由 `App.tsx` 接。 */
interface ChainRun { id: number; ability: string; input: Record<string, unknown> }
let runner: { run: (one: ChainRun) => void; stop: (id: number) => void } | undefined;
export const onChainRun = (to: typeof runner) => void (runner = to);

/** 不是哪个工具发来的事。认得就返回真。 */
export function heard(name: string, data: unknown): boolean {
  switch (name) {
    case "doorAsk":
      waiting.update((all) => [...all, { ...(data as DoorAsk), guest: guestName((data as DoorAsk).who, (data as DoorAsk).guest) }]);
      return true;
    case "doorHello": {
      const { guest, name } = data as { guest: string; name: string };
      waiting.update((all) => [...all, { ask: 0, who: guest, guest: name, tool: "", ability: "", input: {}, files: [], quiet: false, read: [], label: null }]);
      return true;
    }
    case "doorDrop":
      waiting.update((all) => all.filter((one) => !one.tool || one.ask !== (data as { ask: number }).ask));
      return true;
    case "doorMoved":
      clearTimeout(later);
      if (watched) later = setTimeout(() => void loadDoor().catch((error: unknown) => console.warn(String(error))), 200);
      return true;
    case "chainRun":
      runner?.run(data as ChainRun);
      return true;
    case "chainStop":
      runner?.stop((data as { id: number }).id);
      return true;
  }
  return false;
}

/** 一格参数写成给人看的字。 */
export function shownValue(value: unknown): string {
  if (typeof value === "boolean") return t(value ? "setting.on" : "setting.off");
  if (Array.isArray(value)) return value.map(shownValue).join("\n");
  return typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");
}
/** 小窗里写的几行：参数叫什么、填了什么。没填的不写。 */
export const shownInput = (one: Ability | undefined, input: Record<string, unknown>) =>
  Object.entries(input).filter(([, value]) => value !== null && value !== "" && !(Array.isArray(value) && !value.length)).map(([id, value]) => ({ id, title: one?.input.find((field) => field.id === id)?.title ?? id, value: shownValue(value) }));
