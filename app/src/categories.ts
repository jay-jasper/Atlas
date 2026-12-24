// 16 个类别。`id` 写在工具的 `atlas.json` 里，不能改；名字在 `locales/` 里。
// 图标底色配白色图标，对比度都不低于 4.5。
export const CATEGORIES = {
  launcher: "#2F5D9C",
  capture: "#A94D17",
  recording: "#A8323E",
  "clipboard-text": "#A3195B",
  monitor: "#3E6B3A",
  desktop: "#2F6F8F",
  input: "#6A5A1E",
  files: "#7A5230",
  system: "#4A6572",
  audio: "#7B3F98",
  speech: "#B0306A",
  ai: "#5B4A9C",
  productivity: "#1F7560",
  color: "#9A4A00",
  developer: "#46549E",
  automation: "#5C6420",
} as const;
export type CategoryId = keyof typeof CATEGORIES;
