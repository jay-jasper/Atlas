// 告诉工具现在是什么样子：颜色、强调色、字体。
import { accentColor } from "nsh";
import { lookNow, looksOf } from "./state";
import type { Skin } from "./theme";
import { shadesOf } from "./categories";
import type { Tool } from "./tools";

/** 没带自己的样子、又跟随系统时，工具的大窗口用工具图标的颜色点缀，一眼认得出是哪个。 */
export function lookOf(skin: Skin, tool?: Pick<Tool, "id" | "color" | "category" | "language">) {
  const { panel, text, sub, selected, shore, land } = skin.colors;
  return {
    dark: skin.dark, theme: skin.theme, font: skin.font,
    colors: { panel, text, sub, selected, shore, land, fill: skin.fill },
    page: skin.page,
    ...(tool && {
      ...(tool.language && { language: tool.language, chinese: tool.language.startsWith("zh") }),
      look: lookNow(tool.id)?.id ?? "follow",
      looks: looksOf(tool.id).map(({ id, name, light, dark }) => ({ id, name, ...(skin.dark ? (dark ?? light) : (light ?? dark))! })),
    }),
    accent: skin.accent ?? (tool ? shadesOf(tool)[skin.dark ? 0 : 1] : (accentColor() ?? "#0A66D0")),
  };
}
