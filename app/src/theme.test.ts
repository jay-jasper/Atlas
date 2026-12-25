import { expect, test } from "nsh/test";
import { colorsOf, contrast, over, PANEL_OPACITY, panelOpacity, schemeOf, THEME_IDS, THEMES } from "./theme";

test("跟随系统和 17 套主题的文字都看得清", () => {
  expect(THEME_IDS.length).toBe(18);
  const bad: string[] = [];
  for (const id of THEME_IDS) {
    for (const scheme of ["light", "dark"] as const) {
      if (!(scheme in THEMES[id])) continue;
      const c = colorsOf(id, scheme);
      // 系统的玻璃自己会压住底下的颜色，最坏也只剩这么深浅；其余主题按底下是纯黑纯白算
      const worst = id !== "system" ? ["#000000", "#FFFFFF"] : scheme === "light" ? ["#A0A0A0", "#FFFFFF"] : ["#000000", "#606060"];
      for (const below of worst) {
        const base = over(c.panel, panelOpacity(id), below);
        const seen = (hex: string) => (id === "system" ? over(hex, 1, base) : over(hex, PANEL_OPACITY, below));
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

test("只有一版的主题不跟系统", () => {
  expect(schemeOf("foil", "light")).toBe("dark");
  expect(schemeOf("clay", "dark")).toBe("light");
  expect(schemeOf("atlas", "dark")).toBe("dark");
});
