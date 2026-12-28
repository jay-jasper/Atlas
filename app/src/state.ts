// 整个应用共用的状态：用哪套主题。
import { colorScheme, computed, signal, Storage } from "nsh";
import { alpha, colorsOf, panelOpacity, type Scheme, schemeOf, textureOf, THEME_IDS, type ThemeId } from "./theme";

const THEME_KEY = "theme";
const themeId = signal<ThemeId>("system");

/** 现在要用的 7 种颜色。 */
export const colors = computed(() => colorsOf(themeId(), colorScheme() as Scheme));
/** 面板盖在玻璃上的底色。 */
export const panelFill = () => alpha(colors().panel, panelOpacity(themeId()));
/** 面板的底：系统的玻璃，上面盖一层主题色。旧系统没有玻璃，用模糊代替。 */
export const glass = () => ({
  borderRadius: 20, overflow: "hidden" as const, glassEffect: "regular" as const, backdropFilter: "blur(30px)", backgroundColor: panelFill(),
});
/** 普通窗口全部跟系统，和主题无关。 */
export const windowColors = computed(() => colorsOf("system", colorScheme() as Scheme));
/** 现在主题的花纹。 */
export const texture = computed(() => textureOf(themeId(), colorScheme() as Scheme));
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
