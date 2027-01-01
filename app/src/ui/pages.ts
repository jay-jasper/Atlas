// 每页的图标。前三页天天用，后面是设置。
import type { Page } from "../find";

export const SYMBOLS: Record<Page, string> = {
  overview: "house.fill", tools: "square.stack.3d.up.fill", store: "bag.fill",
  general: "gearshape.fill", launcher: "magnifyingglass", keyboard: "keyboard.fill", shortcuts: "command", bar: "menubar.rectangle", ai: "sparkles", chains: "point.topleft.down.to.point.bottomright.curvepath", widgets: "rectangle.3.group.fill",
  themes: "paintpalette.fill", notices: "bell.fill", sync: "arrow.triangle.2.circlepath", backup: "clock.arrow.circlepath", permissions: "hand.raised.fill", advanced: "wrench.and.screwdriver.fill", about: "info",
};
