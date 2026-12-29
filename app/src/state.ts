// 整个应用共用的状态：Atlas 用哪套主题，每个工具用自己的哪套样子。
import { colorScheme, computed, context, signal, Storage } from "nsh";
import { type MyTheme, pref } from "./prefs";
import { alpha, type Font, FONTS, type Palette, type Scheme, type Skin, skinOfPalette, skinOfTheme, THEME_IDS, type ThemeId } from "./theme";

const THEME_KEY = "theme";
const LOOKS_KEY = "looks";
/** 自带的主题，或者用户自己配的 `mine:编号`。 */
const themeId = signal<string>("system");
const system = () => colorScheme() as Scheme;

/** 工具作者配的一套样子，写在清单的 `looks` 里。 */
export interface ToolLook {
  id: string;
  name: string;
  font?: Font | null;
  light?: Palette | null;
  dark?: Palette | null;
}
/** 用户在工具自己的界面里选的哪一套；`follow` 是跟 Atlas 一样。没选就是第一套。 */
const chosen = signal<Record<string, string>>({});
/** 工具带来的，由 `tools.ts` 放进来。 */
const brought = signal<Record<string, ToolLook[]>>({});
export const setBrought = (all: Record<string, ToolLook[]>) => brought.set(all);

const isTheme = (id: unknown): id is ThemeId => THEME_IDS.includes(id as ThemeId);
const MINE = "mine:";
export const mineId = (theme: MyTheme) => MINE + theme.id;
export const myTheme = (id: string) => pref("mine").find((one) => mineId(one) === id);
/** 只有一版的，深浅都用它。 */
export function skinOfMine(theme: MyTheme, scheme: Scheme): Skin {
  const isDark = scheme === "dark" ? Boolean(theme.dark) : !theme.light;
  return skinOfPalette((isDark ? theme.dark : theme.light)!, isDark, theme.font ?? "system");
}
/** 一套主题的样子；删掉了的、不认识的按跟随系统。 */
export function skinOfId(id: string, scheme: Scheme): Skin {
  const mine = myTheme(id);
  return mine ? skinOfMine(mine, scheme) : skinOfTheme(isTheme(id) ? id : "system", scheme);
}
/** 系统是深色、又另外选了深色时用的，就用那套。 */
const themeNow = () => (system() === "dark" && pref("darkTheme")) || themeId();
/** Atlas 自己的样子：主题，加上用户另外改的强调色、字体、透明度、花纹。 */
export const skin = computed((): Skin => {
  const of = skinOfId(themeNow(), system());
  const cover = pref("cover");
  return {
    ...of, accent: pref("accent") || of.accent, font: pref("font") || of.font, texture: pref("texture") ? of.texture : undefined,
    fill: cover < 0 ? of.fill : alpha(of.colors.panel, cover / 100),
  };
});
/** 什么都没改的跟随系统：这时才用系统自己的控件，它们只认系统的颜色。 */
export const isPlain = () => skin().theme === "system" && !skin().accent;

/** 工具带的几套。 */
export const looksOf = (tool: string): ToolLook[] => brought()[tool] ?? [];
/** 工具现在用的那套；没带、或者选了跟 Atlas 一样，是 `undefined`。 */
export function lookNow(tool: string): ToolLook | undefined {
  const [mine, all] = [chosen()[tool], looksOf(tool)];
  return mine === "follow" ? undefined : (all.find((one) => one.id === mine) ?? all[0]); // 新版里没有这一套了，就用默认的
}
/** 工具界面的整套样子。 */
export function skinOf(tool: string | null | undefined): Skin {
  const look = tool ? lookNow(tool) : undefined;
  if (!look) return skin();
  const isDark = system() === "dark" ? Boolean(look.dark) : !look.light;
  return skinOfPalette((isDark ? look.dark : look.light)!, isDark, look.font ?? "system");
}
export function chooseLook(tool: string, id: string): void {
  if (id !== "follow" && !looksOf(tool).some((one) => one.id === id)) return;
  chosen.update((all) => ({ ...all, [tool]: id }));
  void Storage.setItem(LOOKS_KEY, JSON.stringify(chosen()));
}

/** 在工具的窗口里是那个工具的样子，别处是 Atlas 的。 */
export const Skinned = context<() => Skin>(skin);

/** 面板用的 7 种颜色。 */
export const colors = computed(() => skin().colors);
/** 面板的底：系统的玻璃，上面盖一层主题色。旧系统没有玻璃，用模糊代替。 */
export const glass = (of: Skin = skin()) => ({
  borderRadius: pref("radius"), overflow: "hidden" as const, glassEffect: "regular" as const, backdropFilter: "blur(30px)", backgroundColor: of.fill,
});
/** 面板里的卡片：`water` 换成放得下小字的那种。 */
export const cardColors = computed(() => ({ ...skin().colors, water: skin().theme === "system" ? skin().colors.water : skin().page.water }));
/** 主界面和普通窗口的颜色。 */
export const pageColors = computed(() => skin().page);
/** 现在的主题是不是深色。 */
export const isDark = () => skin().dark;
export const currentTheme = () => themeId();
export const fontOf = (of: Skin) => FONTS[of.font];

export async function loadTheme(): Promise<void> {
  const [saved, looks] = await Promise.all([Storage.getItem(THEME_KEY), Storage.getItem(LOOKS_KEY)]);
  if (saved) themeId.set(saved); // 不认识的会按跟随系统显示
  if (!looks) return;
  try {
    chosen.set(JSON.parse(looks) as Record<string, string>);
  } catch (error) {
    console.warn(String(error)); // 坏了就都用默认的
  }
}

export function chooseTheme(id: string): void {
  themeId.set(id);
  void Storage.setItem(THEME_KEY, id);
}
