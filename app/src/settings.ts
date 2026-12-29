// 用户的设置。快捷键的登记也在这里，设不上时记下来给设置窗口显示。
import { Shell } from "atlas-native";
import { localeSettings, platform, signal, Storage } from "nsh";
import { Application, GlobalShortcut } from "nsh/desktop";
import { setLocale } from "nsh/i18n";
import { pref } from "./prefs";

export type Language = "system" | "zh" | "en";

const LANGUAGE_KEY = "language";
const SHORTCUT_KEY = "shortcut";
// Windows 上 Alt+空格 是窗口菜单，Ctrl+空格 是切换输入法
export const DEFAULT_SHORTCUT = platform.os === "windows" ? "ctrl+alt+space" : "alt+space";

/** 打开面板时换成用户要的输入法，关了换回原来的。 */
let switched = false;
export function switchKeyboard(on: boolean): void {
  if (on ? !pref("keyboard") : !switched) return;
  switched = on;
  Shell.useKeyboard(on ? pref("keyboard") : null);
}

const TRAY_KEY = "menuBar";
const trayChoice = signal(true);
/** 菜单栏里有没有图标。 */
export const inMenuBar = () => trayChoice();
export const loadMenuBar = async () => trayChoice.set((await Storage.getItem(TRAY_KEY)) !== "no");
export function showInMenuBar(on: boolean): void {
  trayChoice.set(on);
  void Storage.setItem(TRAY_KEY, on ? "yes" : "no");
}

const GLOW_KEY = "glow";
const glowChoice = signal(false);
/** 有工具在等用户时，屏幕边缘亮一下。 */
export const glows = () => glowChoice();
export const loadGlow = async () => glowChoice.set((await Storage.getItem(GLOW_KEY)) === "yes");
export function setGlow(on: boolean): void {
  glowChoice.set(on);
  void Storage.setItem(GLOW_KEY, on ? "yes" : "no");
}

const languageChoice = signal<Language>("system");
const shortcutKeys = signal(DEFAULT_SHORTCUT);
const shortcutFailed = signal(false);
const loginItem = signal(false);

export const language = () => languageChoice();
export const shortcut = () => shortcutKeys();
export const shortcutTaken = () => shortcutFailed();
export const opensAtLogin = () => loginItem();
/** 用户的语言，最想看的在前：在 Atlas 里选的，然后是系统里的。工具按它挑。 */
export const languages = (): string[] => {
  const mine = language();
  return [...new Set([...(mine === "system" ? [] : [mine]), ...localeSettings().languages])];
};
/** Atlas 自己只有中英文，用先轮到的那种。 */
export const chinese = () => languages().find((tag) => /^(zh|en)\b/i.test(tag))?.toLowerCase().startsWith("zh") ?? false;

export async function loadLanguage(): Promise<void> {
  const saved = await Storage.getItem(LANGUAGE_KEY);
  if (saved === "zh" || saved === "en") chooseLanguage(saved);
}

export function chooseLanguage(next: Language): void {
  languageChoice.set(next);
  setLocale(next === "system" ? null : next);
  void Storage.setItem(LANGUAGE_KEY, next);
}

export async function loadLoginItem(): Promise<void> {
  loginItem.set(await Application.launchAtLogin().catch(() => false));
}

/** 改不了就保持原样，返回 `false`。 */
export async function openAtLogin(on: boolean): Promise<boolean> {
  try {
    await Application.setLaunchAtLogin(on);
  } catch {
    return false;
  } finally {
    await loadLoginItem();
  }
  return loginItem() === on;
}

let pressed = () => {};

/** 登记打开 Atlas 的键。返回能不能用。 */
export async function startShortcut(onPress: () => void): Promise<boolean> {
  pressed = onPress;
  shortcutKeys.set((await Storage.getItem(SHORTCUT_KEY)) ?? DEFAULT_SHORTCUT);
  const ok = await GlobalShortcut.register(shortcutKeys(), () => pressed());
  shortcutFailed.set(!ok);
  return ok;
}

/** 换一个键。新的登记不上就留着原来的。 */
export async function changeShortcut(next: string): Promise<boolean> {
  const old = shortcutKeys();
  if (!next || (next === old && !shortcutFailed())) return true;
  if (!(await GlobalShortcut.register(next, () => pressed()))) return false;
  if (next !== old) GlobalShortcut.unregister(old);
  shortcutKeys.set(next);
  shortcutFailed.set(false);
  void Storage.setItem(SHORTCUT_KEY, next);
  return true;
}
