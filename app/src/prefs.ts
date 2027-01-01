// 用户能改的零碎设置，都在一个地方：有哪些、默认是什么、存着的对不对。大的几样（语言、主题、首页）各有自己的文件。
import { signal, Storage } from "nsh";
import type { Font, Palette } from "./theme";

const KEY = "prefs";
interface Rule<T> {
  usual: T;
  /** 存着的可能是坏的，也可能是别的版本写的。 */
  ok: (value: unknown) => boolean;
}
/** 几个里选一个，第一个是默认的。 */
const one = <T extends string | number>(...all: T[]): Rule<T> => ({ usual: all[0]!, ok: (value) => all.includes(value as T) });
const number = (usual: number, min: number, max: number): Rule<number> => ({ usual, ok: (value) => typeof value === "number" && value >= min && value <= max });
const flag = (usual: boolean): Rule<boolean> => ({ usual, ok: (value) => typeof value === "boolean" });
const text = (usual = "", fits = /^[^]{0,2000}$/): Rule<string> => ({ usual, ok: (value) => typeof value === "string" && fits.test(value) });
const list = <T = string>(usual: T[], fits: (one: T) => boolean = (one) => typeof one === "string"): Rule<T[]> => ({ usual, ok: (value) => Array.isArray(value) && value.every((one) => one !== null && fits(one as T)) });

/** 搜出来的分几种，能逐种关掉、换顺序。 */
export const SOURCES = ["command", "app", "system", "setting", "file"] as const;
export type Source = (typeof SOURCES)[number];
/** 不想再搜到的。文件夹里的也都不显示。 */
export interface Hidden { id: string; title: string }
/** 用户自己配的一套颜色，至少有一版。 */
export interface MyTheme { id: string; name: string; font?: Font; light?: Palette; dark?: Palette }
/** 一格参数从哪来：写死的，做的时候问我，选中的文字，选中的文件，前面第几步给的里面的哪一处。 */
export type From = { is: "fixed"; value: unknown } | { is: "ask" } | { is: "text" } | { is: "files" } | { is: "step"; step: number; at: (string | number)[] };
/** 连着做的一步。`wait` 的 `value` 是秒数，`ability` 的是 `工具/能力`，`ai` 的是一句要求。 */
export interface Step { kind: "command" | "open" | "wait" | "ability" | "ai"; value: string; title: string; input?: Record<string, From> }
/** `tell` 是写给 AI 的说明，写了才能把整条交给 AI 用。 */
export interface Chain { id: string; name: string; steps: Step[]; hotkey?: string; tell?: string }
export type NoticeWay = "quiet" | "toast" | "off";

const COLOR = /^#[0-9a-f]{6}$/i;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isPalette = (value: unknown): value is Palette => typeof value === "object" && value !== null && ["panel", "text", "sub", "selected", "accent"].every((key) => COLOR.test(String((value as Record<string, unknown>)[key])));
export const isMyTheme = (value: unknown): value is MyTheme => {
  const it = value as MyTheme | null;
  return typeof it?.id === "string" && typeof it.name === "string" && (it.light !== undefined || it.dark !== undefined) && [it.light, it.dark].every((one) => one === undefined || isPalette(one));
};
const STEPS = ["command", "open", "wait", "ability", "ai"];
const isFrom = (from: unknown): from is From => {
  const it = from as { is?: string; step?: unknown; at?: unknown } | null;
  return ["fixed", "ask", "text", "files"].includes(it?.is ?? "") || (it?.is === "step" && Number.isInteger(it.step) && (it.step as number) >= 0 && Array.isArray(it.at) && it.at.every((key) => typeof key === "string" || typeof key === "number"));
};
const isStep = (step: Step | null) => STEPS.includes(step?.kind ?? "") && typeof step!.value === "string" && typeof step!.title === "string" && (step!.input === undefined || (typeof step!.input === "object" && step!.input !== null && Object.values(step!.input).every(isFrom)));

export const PREFS = {
  // 打开在哪、说话的样子
  screen: one("mouse", "window", "primary"),
  /** 用户把面板拖到了哪：中间在屏幕宽的几分之几，上边在高的几分之几。空的是默认的地方。 */
  spot: { usual: null, ok: (value) => value === null || ["x", "y"].every((key) => { const n = (value as Record<string, unknown>)[key]; return typeof n === "number" && n >= 0 && n <= 1; }) } as Rule<{ x: number; y: number } | null>,
  toastAt: one("bottom", "top"),
  toastStay: one(2, 1, 4, 8),
  sounds: flag(false),
  // 算和换算
  degrees: one("auto", "c", "f"),
  currency: text("", /^([A-Z]{3})?$/),
  city: text(),
  // 搜什么
  sources: list([...SOURCES] as string[]),
  off: list<string>([]),
  order: one("best", "mine"),
  hidden: list<Hidden>([], (it) => typeof it.id === "string" && typeof it.title === "string"),
  pinned: list<string>([]),
  // 怎么搜
  care: one("usual", "loose", "strict"),
  pinyin: flag(true),
  learn: flag(true),
  /** 在搜索框里按 Tab 问 AI。 */
  askTab: flag(true),
  history: flag(true),
  selection: flag(true),
  // 怎么显示
  rows: number(8, 5, 12),
  density: one("usual", "tight", "roomy"),
  side: flag(true),
  preview: flag(true),
  // 拿打的字还能去哪
  elsewhere: list(["web", "atlas.chat/chat", "atlas.translate/translate", "atlas.translate/look", "dict", "files", "inside", "atlas.clipboard/history", "atlas.snippets/search", "market"]),
  /** 搜到了也列在最后；关掉就只在没搜到时列。 */
  always: flag(true),
  engine: one("auto", "google", "bing", "baidu", "duckduckgo", "custom"),
  engineUrl: text(),
  // 按键
  home: one(300, 0, 30, 60, 180, -1),
  escape: one("back", "close"),
  moves: one("none", "emacs", "vim"),
  /** 打开时换成哪个输入法；`english` 是英文键盘，空的不换。 */
  keyboard: text(),
  twice: one("", "cmd", "alt", "ctrl", "shift"),
  // 外观
  darkTheme: text(),
  accent: text("", /^(#[0-9a-f]{6})?$/i),
  size: one(1, 0.9, 1.1, 1.25),
  /** 面板盖多少颜色在玻璃上，百分之几；-1 是主题自己的。 */
  cover: number(-1, -1, 100),
  radius: number(20, 0, 28),
  font: one<"" | Font>("", "system", "rounded", "serif", "mono"),
  texture: flag(true),
  motion: flag(true),
  mine: list<MyTheme>([], isMyTheme),
  // 提醒
  notices: { usual: {}, ok: (value) => typeof value === "object" && value !== null && Object.values(value).every((way) => ["quiet", "toast", "off"].includes(way as string)) } as Rule<Record<string, NoticeWay>>,
  hush: flag(false),
  hushFrom: text("22:00", CLOCK),
  hushTo: text("08:00", CLOCK),
  // 快捷键
  /** 给常用的命令提快捷键的建议；`noKeys` 是说了不用的。 */
  offerKeys: flag(true),
  noKeys: list<string>([]),
  // 菜单栏
  /** 点 Atlas 图标弹出来的小窗有哪几样：前三样的位置是定好的，其余的照这里的顺序，也可以是主界面的一页。 */
  barShows: list(["search", "busy", "quick", "main", "store", "settings", "quit"]),
  /** 小窗里的常用命令，也可以是应用、文件。空的是跟着首页。 */
  barQuick: list<string>([]),
  // 连着做
  chains: list<Chain>([], (it) => typeof it.id === "string" && typeof it.name === "string" && (it.tell === undefined || typeof it.tell === "string") && Array.isArray(it.steps) && it.steps.every(isStep)),
} satisfies Record<string, Rule<never> | Rule<unknown>>;

export type PrefName = keyof typeof PREFS;
export type Prefs = { [K in PrefName]: (typeof PREFS)[K] extends Rule<infer T> ? T : never };
/** 只有开和关的几项。 */
export type FlagName = { [K in PrefName]: Prefs[K] extends boolean ? K : never }[PrefName];
export const NAMES = Object.keys(PREFS) as PrefName[];

/** 只存改过的，默认的以后还能调。 */
const kept = signal<Partial<Prefs>>({});
export const pref = <K extends PrefName>(name: K): Prefs[K] => (kept()[name] ?? PREFS[name].usual) as Prefs[K];
export const changed = (name: PrefName) => name in kept();
export const isFlag = (name: PrefName): name is FlagName => typeof PREFS[name].usual === "boolean";

const save = () => void Storage.setItem(KEY, JSON.stringify(kept()));
export function setPref<K extends PrefName>(name: K, value: Prefs[K]): void {
  if (!PREFS[name].ok(value)) return;
  if (JSON.stringify(value) === JSON.stringify(PREFS[name].usual)) return resetPrefs(name);
  kept.update((all) => ({ ...all, [name]: value }));
  save();
}
export function resetPrefs(...names: PrefName[]): void {
  kept.update((all) => Object.fromEntries(Object.entries(all).filter(([name]) => !names.includes(name as PrefName))) as Partial<Prefs>);
  save();
}
/** 认识的、对的才留下。 */
export const checked = (raw: unknown): Partial<Prefs> =>
  Object.fromEntries(Object.entries((typeof raw === "object" && raw) || {}).filter(([name, value]) => Object.hasOwn(PREFS, name) && PREFS[name as PrefName].ok(value))) as Partial<Prefs>;
export async function loadPrefs(): Promise<void> {
  try {
    kept.set(checked(JSON.parse((await Storage.getItem(KEY)) ?? "{}")));
  } catch (error) {
    console.warn(String(error)); // 坏了就都用默认的
  }
}

/** 列表里加一个、拿掉一个、挪到第几个。 */
export const withOne = <T,>(all: T[], one: T) => (all.includes(one) ? all : [...all, one]);
export const without = <T,>(all: T[], one: T) => all.filter((it) => it !== one);
export function movedTo<T>(all: T[], one: T, to: number): T[] {
  const rest = without(all, one);
  return [...rest.slice(0, to), one, ...rest.slice(to)];
}

/** 现在是不是勿扰的时候。从晚上到第二天早上也行；两头一样是不勿扰。 */
export function hushed(now = new Date()): boolean {
  if (!pref("hush")) return false;
  const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
  const [at, from, to] = [now.getHours() * 60 + now.getMinutes(), minutes(pref("hushFrom")), minutes(pref("hushTo"))];
  return from <= to ? at >= from && at < to : at >= from || at < to;
}
