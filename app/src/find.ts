// 每页有哪些设置。主界面的侧栏和搜索面板都从这里找，开关能当场切。
import { signal } from "nsh";
import { glows, inMenuBar, openAtLogin, opensAtLogin, setGlow, showInMenuBar } from "./settings";
import { type FlagName, isFlag, pref, type PrefName, setPref } from "./prefs";
import { t } from "./text";

export const FINDABLE = {
  overview: [], tools: [], store: [],
  general: ["settings.login", "settings.menuBar", "bar.tools", "settings.language", "shortcut.open", "pref.screen", "pref.spot", "pref.toastAt", "pref.toastStay", "pref.sounds", "pref.degrees", "pref.currency", "pref.city", "picks.title", "market.auto"],
  launcher: ["launcher.shows", "launcher.height", "launcher.width", "launcher.cards", "launcher.commands", "launcher.sources", "pref.order", "pref.hidden", "files.folders", "launcher.elsewhere", "pref.always", "pref.engine", "pref.care", "pref.pinyin", "pref.learn", "pref.history", "pref.selection", "pref.rows", "pref.density", "pref.side", "pref.preview"],
  keyboard: ["pref.escape", "pref.home", "pref.moves", "pref.keyboard", "pref.twice"],
  shortcuts: ["shortcut.tools", "alias.title", "shortcut.others"],
  ai: ["ai.main", "ai.spare", "pref.askTab", "ai.linked", "ai.more", "ai.byKey", "ai.who", "ai.usage"],
  chains: [],
  widgets: ["widgets.desktop"],
  themes: ["theme.title", "pref.darkTheme", "theme.mine", "pref.accent", "pref.size", "pref.cover", "pref.radius", "pref.font", "pref.texture", "pref.motion"],
  notices: ["notices.tools", "pref.hush", "settings.glow"],
  sync: ["sync.title", "sync.tools"],
  backup: ["backup.export", "backup.import", "backup.recent", "backup.reset"],
  permissions: ["permission.system"],
  advanced: ["advanced.usage", "advanced.cache", "advanced.log", "developer.mode", "developer.folder", "developer.file", "developer.github"],
  about: ["settings.version", "welcome.title"],
} as const satisfies Record<string, readonly string[]>;
export type Page = keyof typeof FINDABLE;
export type Findable = (typeof FINDABLE)[Page][number];
export const PAGE_IDS = Object.keys(FINDABLE) as Page[];

interface Switch { on: () => boolean; set: (on: boolean) => unknown }
const SWITCHES: Partial<Record<Findable, Switch>> = {
  "settings.login": { on: opensAtLogin, set: openAtLogin },
  "settings.menuBar": { on: inMenuBar, set: showInMenuBar },
  "settings.glow": { on: glows, set: setGlow },
};
const flagOf = (key: string): FlagName | undefined => {
  const name = key.slice(5) as PrefName;
  return key.startsWith("pref.") && isFlag(name) ? name : undefined;
};
/** 只有开和关的，给出怎么切。 */
export function switchOf(key: string): Switch | undefined {
  const flag = flagOf(key);
  return flag ? { on: () => pref(flag), set: (on) => setPref(flag, on) } : SWITCHES[key as Findable];
}

/** 从搜索里点过来，要找的那一项：那一行亮一下，收着的“更多”打开。 */
const sought = signal("");
export const isSought = (key: string) => sought() === key;
export const seek = (key: string) => sought.set(key);

const HEAD = "atlas:";
export const isSetting = (id: string) => id.startsWith(HEAD);
/** `atlas:launcher/pref.rows` 是哪一页的哪一项；光有页名的没有 `key`。 */
export function settingAt(id: string): { page: Page; key: string } {
  const [page = "general", key = ""] = id.slice(HEAD.length).split("/");
  return { page: page as Page, key };
}
/** 一项设置现在叫什么。 */
export function settingTitle(id: string): string {
  const { page, key } = settingAt(id);
  return t((key || `main.${page}`) as Findable);
}
/** 交给搜索的：每页，和每页里的每一项。 */
export const settingNames = () =>
  PAGE_IDS.flatMap((page) => {
    const name = t(`main.${page}`);
    return [
      { id: `${HEAD}${page}`, title: name, alias: "", names: [] as string[], keywords: ["设置", "Settings"], tool: "" },
      ...FINDABLE[page].map((key) => ({ id: `${HEAD}${page}/${key}`, title: t(key), alias: "", names: [] as string[], keywords: [] as string[], tool: name })),
    ];
  });
