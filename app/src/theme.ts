// 跟随系统的外观，和 19 套主题。每套 7 种颜色；只写一版的主题深浅固定。
export interface Colors {
  panel: string;
  text: string;
  /** 次要文字，只放在面板和选中行上；放在水面上看不清。 */
  sub: string;
  selected: string;
  water: string;
  shore: string;
  land: string;
}
export type Scheme = "light" | "dark";

const KEYS = ["panel", "text", "sub", "selected", "water", "shore", "land"] as const;
const colors = (list: string): Colors => {
  const values = list.split(" ");
  return Object.fromEntries(KEYS.map((key, i) => [key, values[i]])) as unknown as Colors;
};

export const THEMES = {
  // 底是系统的玻璃，其余是叠在上面的半透明色，和系统控件的填充色一样
  system: {
    light: colors("#F6F6F7 #1D1D1F #48484D #0000001A #0000000D #FFFFFF59 #FFFFFFA6"),
    dark: colors("#1E1E20 #F5F5F6 #CDCDD2 #FFFFFF21 #FFFFFF12 #FFFFFF14 #FFFFFF1F"),
  },
  atlas: {
    light: colors("#F8FBFC #1F2F3A #4E606C #D3E4EB #CBE0E8 #DCEBF0 #F2E8CC"),
    dark: colors("#16232B #E9F0F3 #A9BBC5 #2A4553 #1A3340 #254959 #3B3928"),
  },
  plain: {
    light: colors("#F6F6F7 #1D1D1F #56565B #DFE1E5 #E4E5E8 #ECEDF0 #FBFBFC"),
    dark: colors("#1F1F21 #F2F2F3 #B0B0B6 #3A3A3F #29292C #323236 #3D3D42"),
  },
  aurora: {
    light: colors("#F5F5FE #23234A #4E4E76 #DAD9FA #CDDDF7 #DCE5FB #E9DDF8"),
    dark: colors("#15162B #EDEDFC #B4B5DB #33356B #17304A #22405C #3B2D5E"),
  },
  elements3d: { dark: colors("#12152B #E8F3FF #A6B8D6 #263A66 #0F2244 #17335E #33285C") },
  biophilic: { light: colors("#FBFAF4 #26331F #4C5A41 #DCE7D0 #CADFE6 #DCEAE9 #DDE3C4") },
  clay: { light: colors("#F3EDFB #372C4F #5A4D73 #E2D3F5 #D3EADF #E2F1E8 #F6D9E0") },
  fabric: { light: colors("#F9F4E8 #3A3024 #5E503A #E8DAC0 #CBD5E2 #DAE1E9 #E6D7BC") },
  gradient: { light: colors("#FBF6FB #2F1F52 #5A4778 #E6DAFA #D9D6FA #E8E2FB #FCDDD0") },
  inkWash: { light: colors("#FBFAF2 #1A1A1A #525252 #E3E1D8 #E4E4DF #EDEDE8 #D6D4CC") },
  kawaii: { light: colors("#FFF6FA #4B2A40 #724861 #FBDCE8 #D3F0E4 #E2F6ED #E6DAF7") },
  nature: { light: colors("#F9F4E9 #2F3325 #545642 #DFE3CC #C7DAE1 #D9E5E6 #E3D7BC") },
  papercraft: { light: colors("#FDF8ED #41291D #674A3A #FBE3CF #C3E0DD #D8EBE8 #FAE3AF") },
  scandi: { light: colors("#FAFAFA #262A2C #545B5E #E1EAE1 #E6EAEC #EFF2F3 #F5E9C8") },
  softUI: { light: colors("#EBF0F7 #2A3350 #4C5776 #D5DDF3 #DCE2EE #E4E9F2 #CDD5E9") },
  neonGlow: { dark: colors("#0D0F1C #EAF2FF #A4B4D4 #1D3A6E #0C1E3A #122C52 #45183F") },
  holographic: { light: colors("#FBF7FE #35264F #5E4D7B #E9DCFA #D2EFF4 #E1F5F8 #FADCEC") },
  foil: { dark: colors("#1F1C19 #F6EDD9 #C4B596 #4A3C22 #2A2723 #38332B #5A4524") },
  // 浅的是白宣纸剪红花，深的是红纸剪白花
  papercut: {
    light: colors("#FDF7EE #3B1210 #6B3530 #F9DCD3 #F7E6D8 #FAEDE2 #FBE6B8"),
    dark: colors("#5A0F14 #FFF3E2 #F0C9B4 #7E1F22 #47090E #6C161A #7A2A17"),
  },
  // 和跟随系统一样透，下面有彩色的光，卡片是半透明的白
  glass: {
    light: colors("#EEF1FF #171B36 #333A5E #6A74FF29 #FFFFFF73 #FFFFFF59 #FFFFFF99"),
    dark: colors("#14172B #F4F6FF #DEE3F8 #FFFFFF26 #FFFFFF14 #FFFFFF14 #FFFFFF1F"),
  },
} satisfies Record<string, Partial<Record<Scheme, Colors>>>;

/** 面板底上的花纹：一种墨色、最浓多浓，花纹怎么画见 `ui/Texture.tsx`。`lights` 是首页上慢慢移动的光。 */
export interface Texture {
  ink: string;
  strength: number;
  lights?: string[];
  /** 主界面右边也画，不只在面板和侧栏；数字是画多浓，那里小字多。 */
  page?: number;
}
export const TEXTURES: Partial<Record<keyof typeof THEMES, Partial<Record<Scheme, Texture>>>> = {
  atlas: { light: { ink: "#8FB4C4", strength: 0.26 }, dark: { ink: "#5C8496", strength: 0.22 } },
  aurora: {
    light: { ink: "#9C97EE", strength: 0.12, lights: ["#B9B4FB", "#A8D3FA", "#DDB9F6"] },
    dark: { ink: "#6A6DE0", strength: 0.12, lights: ["#3A3D9E", "#1A5C76", "#5A348E"] },
  },
  elements3d: { dark: { ink: "#4B74C9", strength: 0.15, lights: ["#23508F", "#4B3088"] } },
  biophilic: { light: { ink: "#8CAF78", strength: 0.24 } },
  clay: { light: { ink: "#CBB2EC", strength: 0.3 } },
  fabric: { light: { ink: "#B79F70", strength: 0.2 } },
  gradient: { light: { ink: "#D8C6F6", strength: 0.1, lights: ["#D3C0FA", "#FBC9B4", "#BFD2FA"] } },
  inkWash: { light: { ink: "#6E6E68", strength: 0.1 } },
  kawaii: { light: { ink: "#F2A3C2", strength: 0.28 } },
  nature: { light: { ink: "#9DB08A", strength: 0.22 } },
  papercraft: { light: { ink: "#D9A777", strength: 0.2 } },
  scandi: { light: { ink: "#9DB3A4", strength: 0.26 } },
  softUI: { light: { ink: "#FFFFFF", strength: 0.6 } },
  neonGlow: { dark: { ink: "#3FA4FF", strength: 0.12, lights: ["#1D4FA8", "#8A1F74"] } },
  holographic: { light: { ink: "#C9A8F2", strength: 0.1, lights: ["#BDEAF6", "#F9C6E2", "#DCCBFA"] } },
  foil: { dark: { ink: "#D8B36A", strength: 0.1 } },
  papercut: { light: { ink: "#C8161D", strength: 0.16, page: 0.4 }, dark: { ink: "#FFE3C2", strength: 0.13, page: 0.45 } },
  glass: {
    light: { ink: "#FFFFFF", strength: 0.5, page: 1, lights: ["#9E8CFF", "#6CCBFF", "#FFA6DA"] },
    dark: { ink: "#FFFFFF", strength: 0.08, page: 1, lights: ["#3D35A3", "#135A78", "#6E2664"] },
  },
};
/** 每套主题自己的强调色：按钮、开关、选中的那一项。没写的用系统的。 */
export const ACCENTS: Partial<Record<keyof typeof THEMES, Partial<Record<Scheme, string>>>> = {
  atlas: { light: "#1F7391", dark: "#6CC1DE" },
  aurora: { light: "#5A52D5", dark: "#9D9AFF" },
  elements3d: { dark: "#6AA6FF" },
  biophilic: { light: "#4A7530" },
  clay: { light: "#7F4FC7" },
  fabric: { light: "#8A5A26" },
  gradient: { light: "#8245DB" },
  inkWash: { light: "#B3261E" },
  kawaii: { light: "#C93672" },
  nature: { light: "#587028" },
  papercraft: { light: "#B34A1F" },
  scandi: { light: "#3A6D60" },
  softUI: { light: "#445CC0" },
  neonGlow: { dark: "#45D3FF" },
  holographic: { light: "#7548CC" },
  foil: { dark: "#E3B95E" },
  papercut: { light: "#C0141B", dark: "#FFC56B" },
  glass: { light: "#4A46D6", dark: "#BAC3FF" },
};
/** 光最亮的地方多浓。 */
export const LIGHT = 0.38;
export const textureOf = (id: ThemeId, system: Scheme): Texture | undefined => TEXTURES[id]?.[schemeOf(id, system)];

export type ThemeId = keyof typeof THEMES;
export const THEME_IDS = Object.keys(THEMES) as ThemeId[];
/** 面板底色的不透明度，底下是系统的玻璃。 */
export const PANEL_OPACITY = 0.92;
/** 跟随系统时少盖一点，让玻璃透出来，又保证文字看得清。 */
export const GLASS_OPACITY = 0.6;
export const panelOpacity = (id: ThemeId) => (id === "system" || id === "glass" ? GLASS_OPACITY : PANEL_OPACITY);

/** 主题实际用哪一版：只有一版的不跟系统。 */
export function schemeOf(id: ThemeId, system: Scheme): Scheme {
  return system in THEMES[id] ? system : system === "dark" ? "light" : "dark";
}

export function colorsOf(id: ThemeId, system: Scheme): Colors {
  return (THEMES[id] as Partial<Record<Scheme, Colors>>)[schemeOf(id, system)]!;
}

/** 主界面和普通窗口的颜色：底、卡片和输入框分出层次，全部不透明。`water` 是卡片，`land` 是输入框。 */
const PAGE: Record<Scheme, Colors> = {
  light: colors("#F4F4F6 #1D1D1F #5E5E65 #0000000F #FFFFFF #E9E9ED #FFFFFF"),
  dark: colors("#19191B #F5F5F6 #B2B2BA #FFFFFF1A #252528 #333338 #FFFFFF14"),
};
/** 玻璃拟态：卡片和输入框也是半透明的，底下的光透得出来。 */
const GLASS_PAGE: Record<Scheme, Colors> = {
  light: colors("#E9EDFF #171B36 #333A5E #5B63F01F #FFFFFF80 #FFFFFF66 #FFFFFFB3"),
  dark: colors("#14172B #F4F6FF #DEE3F8 #FFFFFF21 #FFFFFF14 #FFFFFF1A #FFFFFF1F"),
};
export function pageOf({ panel, text, sub, selected }: Colors, dark: boolean): Colors {
  return dark
    ? { panel: over("#000000", 0.16, panel), text, sub, selected, water: over(selected, 0.36, panel), shore: selected, land: over(selected, 0.6, panel) }
    : { panel: over(selected, 0.22, panel), text, sub, selected, water: over("#FFFFFF", 0.62, panel), shore: selected, land: over("#FFFFFF", 0.8, panel) };
}

export type Font = "system" | "rounded" | "serif" | "mono";
/** 写在最外面的容器上，里面的文字都跟着。 */
/** 系统的圆体 `ui-rounded` 只有 iOS 有，Mac 上用圆体-简。 */
export const FONTS: Record<Font, string> = { system: "", rounded: "font-['Yuanti_SC',ui-rounded]", serif: "font-[ui-serif]", mono: "font-[ui-monospace]" };

/** 工具作者自己配的一套颜色，写在清单的 `looks` 里。 */
export type Palette = Pick<Colors, "panel" | "text" | "sub" | "selected"> & { accent: string };
/** 一处界面的整套样子。 */
export interface Skin {
  /** `own` 是工具自带的。 */
  theme: ThemeId | "own";
  dark: boolean;
  /** 面板用的，和不透明的窗口用的。 */
  colors: Colors;
  page: Colors;
  /** 盖在玻璃上的底色。 */
  fill: string;
  accent?: string;
  texture?: Texture;
  /** 卡片外面的一圈亮边和影子。 */
  edge?: string;
  font: Font;
}
const EDGE: Record<Scheme, string> = {
  light: "0 0 0 1px rgba(255, 255, 255, 0.75), 0 8px 24px rgba(60, 60, 140, 0.10)",
  dark: "0 0 0 1px rgba(255, 255, 255, 0.16), 0 8px 24px rgba(0, 0, 0, 0.22)",
};
export function skinOfTheme(id: ThemeId, system: Scheme, font: Font = "system"): Skin {
  const scheme = schemeOf(id, system);
  const colors = colorsOf(id, system);
  const dark = scheme === "dark";
  return { theme: id, dark, colors, page: id === "system" ? PAGE[scheme] : id === "glass" ? GLASS_PAGE[scheme] : pageOf(colors, dark), fill: alpha(colors.panel, panelOpacity(id)), accent: ACCENTS[id]?.[scheme], texture: textureOf(id, system), edge: id === "glass" ? EDGE[scheme] : undefined, font };
}
export function skinOfPalette({ accent, ...four }: Palette, dark: boolean, font: Font = "system"): Skin {
  const page = pageOf({ ...four, water: four.panel, shore: four.selected, land: four.panel }, dark);
  return { theme: "own", dark, colors: { ...four, water: page.water, shore: page.shore, land: page.land }, page, fill: alpha(four.panel, PANEL_OPACITY), accent, font };
}

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** `#RRGGBBAA` 自己带的不透明度。 */
const own = (hex: string) => (hex.length > 7 ? parseInt(hex.slice(7, 9), 16) / 255 : 1);

/** `#RRGGBB` 加上不透明度。 */
export function alpha(hex: string, opacity: number): string {
  return `rgba(${channels(hex).join(", ")}, ${+(opacity * own(hex)).toFixed(3)})`;
}

/** 半透明的颜色盖在另一种颜色上看到的样子。 */
export function over(hex: string, opacity: number, below: string): string {
  const under = channels(below);
  const top = opacity * own(hex);
  const mixed = channels(hex).map((c, i) => Math.round(c * top + under[i]! * (1 - top)));
  return `#${mixed.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

/** WCAG 对比度。 */
export function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const [r, g, bl] = channels(hex).map((c) => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
