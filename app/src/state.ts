// 整个应用共用的状态：用哪套主题。
import { colorScheme, computed, signal, Storage } from "nsh";
import { colorsOf, type Scheme, schemeOf, THEME_IDS, type ThemeId } from "./theme";

const THEME_KEY = "theme";
const themeId = signal<ThemeId>("atlas");

/** 现在要用的 7 种颜色。 */
export const colors = computed(() => colorsOf(themeId(), colorScheme() as Scheme));
/** 设置窗口用系统的颜色，只跟主题的深浅。 */
export const windowColors = computed(() => colorsOf("plain", schemeOf(themeId(), colorScheme() as Scheme)));
/** 现在的主题是不是深色。 */
export const isDark = () => schemeOf(themeId(), colorScheme() as Scheme) === "dark";
export const currentTheme = () => themeId();

export async function loadTheme(): Promise<void> {
  const saved = (await Storage.getItem(THEME_KEY)) as ThemeId | null;
  if (saved && THEME_IDS.includes(saved)) themeId.set(saved);
}

export function chooseTheme(id: ThemeId): void {
  themeId.set(id);
  void Storage.setItem(THEME_KEY, id);
}
