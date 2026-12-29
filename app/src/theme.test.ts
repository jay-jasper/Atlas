import { expect, test } from "nsh/test";
import { colorsOf, contrast, LIGHT, over, PANEL_OPACITY, panelOpacity, schemeOf, skinOfTheme, type Texture, textureOf, type ThemeId, THEME_IDS, THEMES } from "./theme";

/** 底下是系统的玻璃，盖得少。 */
const clear = (id: ThemeId) => panelOpacity(id) < PANEL_OPACITY;
/** 光、两团光叠着、再加花纹，每种都算一遍。 */
function lit(texture: Texture, base: string): string[] {
  const lights = texture.lights ?? [];
  const spots = [base, ...lights.map((one) => over(one, LIGHT, base)), ...lights.flatMap((one) => lights.filter((other) => other !== one).map((other) => over(other, LIGHT, over(one, LIGHT, base))))];
  return spots.flatMap((spot) => [spot, over(texture.ink, texture.strength, spot)]);
}

test("跟随系统和 19 套主题的文字都看得清", () => {
  expect(THEME_IDS.length).toBe(20);
  const bad: string[] = [];
  for (const id of THEME_IDS) {
    for (const scheme of ["light", "dark"] as const) {
      if (!(scheme in THEMES[id])) continue;
      const c = colorsOf(id, scheme);
      // 系统的玻璃自己会压住底下的颜色，最坏也只剩这么深浅；其余主题按底下是纯黑纯白算
      const worst = !clear(id) ? ["#000000", "#FFFFFF"] : scheme === "light" ? ["#A0A0A0", "#FFFFFF"] : ["#000000", "#606060"];
      for (const below of worst) {
        const base = over(c.panel, panelOpacity(id), below);
        const seen = (hex: string) => (clear(id) ? over(hex, 1, base) : over(hex, PANEL_OPACITY, below));
        const pairs = [
          ["文字/面板", c.text, base],
          ["次要/面板", c.sub, base],
          ["文字/选中", c.text, over(c.selected, 1, base)],
          ["次要/选中", c.sub, over(c.selected, 1, base)],
          ["文字/水面", c.text, seen(c.water)],
          ["文字/浅滩", c.text, seen(c.shore)],
          ["文字/陆地", c.text, seen(c.land)],
        ] as const;
        for (const [name, a, b] of pairs) {
          if (contrast(a, b) < 4.5) bad.push(`${id} ${scheme} ${name} ${contrast(a, b).toFixed(2)}`);
        }
      }
    }
  }
  expect(bad).toEqual([]);
});

test("花纹和光上面的文字也看得清", () => {
  const bad: string[] = [];
  for (const id of THEME_IDS) {
    for (const scheme of ["light", "dark"] as const) {
      if (!(scheme in THEMES[id])) continue;
      const texture = textureOf(id, scheme);
      if (!texture) continue;
      const c = colorsOf(id, scheme);
      for (const below of !clear(id) ? ["#000000", "#FFFFFF"] : scheme === "light" ? ["#A0A0A0", "#FFFFFF"] : ["#000000", "#606060"]) {
        for (const seen of lit(texture, over(c.panel, panelOpacity(id), below))) {
          for (const [name, ink] of [["文字", c.text], ["次要", c.sub]] as const) if (contrast(ink, seen) < 4.5) bad.push(`${id} ${scheme} ${name} ${contrast(ink, seen).toFixed(2)}`);
        }
      }
    }
  }
  expect([...new Set(bad)]).toEqual([]);
});

test("只有一版的主题不跟系统", () => {
  expect(schemeOf("foil", "light")).toBe("dark");
  expect(schemeOf("clay", "dark")).toBe("light");
  expect(schemeOf("atlas", "dark")).toBe("dark");
});

test("主界面用每套主题都看得清，强调色上的字也是", () => {
  const bad: string[] = [];
  for (const id of THEME_IDS) {
    for (const scheme of ["light", "dark"] as const) {
      if (!(scheme in THEMES[id])) continue;
      const { page, accent, texture } = skinOfTheme(id, scheme);
      for (const under of texture?.page ? lit(texture, page.panel) : [page.panel]) for (const key of ["panel", "water", "shore", "land"] as const) {
        const below = key === "panel" ? under : over(page[key], 1, under);
        for (const ink of ["text", "sub"] as const) if (contrast(page[ink], below) < 4.5) bad.push(`${id} ${scheme} ${ink}/${key} ${contrast(page[ink], below).toFixed(2)}`);
        if (accent && contrast(accent, below) < 3) bad.push(`${id} ${scheme} 强调/${key} ${contrast(accent, below).toFixed(2)}`);
      }
      if (accent && Math.max(contrast("#FFFFFF", accent), contrast("#000000", accent)) < 4.5) bad.push(`${id} ${scheme} 强调上的字`);
    }
  }
  expect([...new Set(bad)]).toEqual([]);
});
