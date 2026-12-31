// Atlas 自己的设置：导出、导入、自动留几份、恢复默认。工具里的内容不在里面，那些归“同步”。
import { Tools } from "atlas-native";
import { platform, signal, Storage } from "nsh";
import { Application } from "nsh/desktop";
import { commands, tools } from "./tools";

/** 有哪些设置。汇率、市场缓存、搜过什么这些不算。 */
const KEYS = ["language", "shortcut", "menuBar", "bars", "glow", "prefs", "launcher", "folders", "theme", "looks", "home", "aliases", "things", "picks", "desktop", "autoUpdate"];
/** 只对那一个系统有用的：按键不一样，应用和文件夹的位置也不一样。 */
const OWN = ["shortcut", "folders", "things"];
const KEPT_KEY = "backups";
const MOST = 7;
const DAY_MS = 86_400_000;

export interface Backup {
  atlas: "settings";
  version: 1;
  at: number;
  /** 在哪个系统上存的。 */
  system?: string;
  settings: Record<string, string>;
  /** 每条命令的快捷键。 */
  hotkeys: Record<string, string>;
}
const texts = (value: unknown): value is Record<string, string> => typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every((one) => typeof one === "string");

export async function take(): Promise<Backup> {
  const all = await Promise.all(KEYS.map(async (key) => [key, await Storage.getItem(key)] as const));
  const hotkeys = tools().flatMap((tool) => tool.commands.flatMap((c) => (c.hotkey ? [[c.id, c.hotkey] as const] : [])));
  return { atlas: "settings", version: 1, at: Date.now(), system: platform.os, settings: Object.fromEntries(all.filter((one): one is [string, string] => one[1] !== null)), hotkeys: Object.fromEntries(hotkeys) };
}
/** 读别处来的文件：不是这种格式的不要，不认识的项丢掉。 */
export function read(text: string): Backup | null {
  try {
    const raw = JSON.parse(text) as Partial<Backup> | null;
    if (raw?.atlas !== "settings" || raw.version !== 1 || typeof raw.at !== "number" || !texts(raw.settings) || !texts(raw.hotkeys)) return null;
    return { atlas: "settings", version: 1, at: raw.at, ...(typeof raw.system === "string" && { system: raw.system }), settings: Object.fromEntries(Object.entries(raw.settings).filter(([key]) => KEYS.includes(key))), hotkeys: raw.hotkeys };
  } catch {
    return null;
  }
}

const kept = signal<Backup[]>([]);
/** 自动留的，新的在前。 */
export const backups = () => kept();
const same = (a: Backup, b: Backup) => JSON.stringify([a.settings, a.hotkeys]) === JSON.stringify([b.settings, b.hotkeys]);
async function keep(): Promise<void> {
  const now = await take();
  if (kept()[0] && same(kept()[0]!, now)) return;
  kept.set([now, ...kept()].slice(0, MOST));
  await Storage.setItem(KEPT_KEY, JSON.stringify(kept()));
}
/** 启动时读回来；隔了一天、又改过的，再留一份。 */
export async function startBackups(): Promise<void> {
  try {
    const saved = JSON.parse((await Storage.getItem(KEPT_KEY)) ?? "[]") as unknown[];
    kept.set(saved.flatMap((one) => read(JSON.stringify(one)) ?? []));
  } catch (error) {
    console.warn(String(error)); // 坏了就从头留
  }
  if (Date.now() - (kept()[0]?.at ?? 0) > DAY_MS) await keep();
}

async function put(settings: Record<string, string>): Promise<void> {
  await keep(); // 换错了还能换回来
  for (const key of KEYS) await (settings[key] === undefined ? Storage.removeItem(key) : Storage.setItem(key, settings[key]));
}
/** 是不是别的系统存的。 */
export const isForeign = (from: Backup) => from.system !== undefined && from.system !== platform.os;
/** 换成这一份，然后重新打开 Atlas。没装的工具，它的快捷键先跳过；别的系统存的，快捷键和文件夹留着现在的。 */
export async function restore(from: Backup, restart = () => Application.restart()): Promise<void> {
  if (isForeign(from)) {
    const mine = (await take()).settings;
    const pick = (all: Record<string, string>, own: boolean) => Object.fromEntries(Object.entries(all).filter(([key]) => OWN.includes(key) === own));
    await put({ ...pick(from.settings, false), ...pick(mine, true) });
    return restart();
  }
  await put(from.settings);
  for (const [id, command] of commands()) {
    const keys = from.hotkeys[id] ?? "";
    if (keys !== (command.hotkey ?? "")) Tools.setHotkey(command.tool.id, id.slice(command.tool.id.length + 1), keys);
  }
  restart();
}
/** 全部恢复默认，工具、它们的快捷键和内容都不动。 */
export async function resetAll(restart = () => Application.restart()): Promise<void> {
  await put({});
  restart();
}
