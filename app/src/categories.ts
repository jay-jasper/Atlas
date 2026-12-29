// 16 个类别和图标底色。类别的 `id` 写在工具的 `atlas.json` 里，不能改；名字在 `locales/` 里。
/** 图标底色，从上到下。工具能用 `color` 选一种，不选就按类别。 */
export const PALETTE = {
  pink: ["#EE4479", "#C81B54"],
  red: ["#EE5148", "#C22A23"],
  orange: ["#E06F1A", "#B84B05"],
  brown: ["#A9764A", "#7D5030"],
  green: ["#27995A", "#127040"],
  teal: ["#1E93A5", "#0C6E7E"],
  blue: ["#2F8CF5", "#0B63CE"],
  indigo: ["#6E6BE8", "#4B48C4"],
  purple: ["#A65BD6", "#7E36AD"],
  gray: ["#7F838B", "#5C6068"],
  yellow: ["#C08A00", "#936600"],
} as const;
export type PaletteColor = keyof typeof PALETTE;

export const CATEGORIES = {
  launcher: "indigo",
  capture: "teal",
  recording: "red",
  "clipboard-text": "pink",
  monitor: "gray",
  desktop: "blue",
  input: "brown",
  files: "brown",
  system: "gray",
  audio: "purple",
  speech: "red",
  ai: "purple",
  productivity: "orange",
  color: "green",
  developer: "indigo",
  automation: "teal",
} as const satisfies Record<string, PaletteColor>;
export type CategoryId = keyof typeof CATEGORIES;

/** 一个工具的底色，从浅到深。 */
export const shadesOf = (color: { color?: PaletteColor | null; category: CategoryId } | PaletteColor) => PALETTE[typeof color === "string" ? color : (color.color ?? CATEGORIES[color.category])];
