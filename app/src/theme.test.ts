import { expect, test } from "nsh/test";
import { colorsOf, contrast, over, PANEL_OPACITY, schemeOf, THEME_IDS, THEMES } from "./theme";

test("17 套主题的文字都看得清", () => {
  expect(THEME_IDS.length).toBe(17);
  const bad: string[] = [];
  for (const id of THEME_IDS) {
    for (const scheme of ["light", "dark"] as const) {
      if (!(scheme in THEMES[id])) continue;
      const c = colorsOf(id, scheme);
      for (const below of ["#000000", "#FFFFFF"]) {
        const seen = (hex: string) => over(hex, PANEL_OPACITY, below);
        const pairs = [
          ["文字/面板", c.text, seen(c.panel)],
          ["次要/面板", c.sub, seen(c.panel)],
          ["文字/选中", c.text, c.selected],
          ["次要/选中", c.sub, c.selected],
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
