import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";
import { swatch } from "./swatch";

async function start(picked: string[], bar = true) {
  const kept: Record<string, unknown> = { picked };
  const atlas = fake({ manifest, "screen.pickColor": "#00ff00", "db.run": (steps: { sql: string; params?: string[] }[]) => steps.map(({ sql, params = [] }) => {
    if (sql.startsWith("INSERT")) kept[params[0]!] = JSON.parse(params[1]!);
    return sql.startsWith("SELECT value") && kept[params[0]!] ? [{ value: JSON.stringify(kept[params[0]!]) }] : [];
  }) });
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 800, height: 440, host: atlas.host } as never);
  await app.host.send("look", { chinese: true, bar } as never);
  await app.wait(80);
  return { app, atlas, bar: () => atlas.calls("menuBar.set").at(-1), copied: () => atlas.calls("clipboard.write").map((one) => one.text) };
}
test("图标旁是刚取的颜色，停了也留着；取了新的就换", async () => {
  const { app, bar, copied } = await start(["#ff8800"]);
  expect(bar()).toEqual({ keep: true, small: { image: swatch("#ff8800") }, parts: [{ icon: "assets/bar.svg" }, { image: swatch("#ff8800") }], tip: "#ff8800" });
  await app.host.send("run", { command: "pick", input: null } as never);
  await app.waitUntil(() => bar().tip === "#00ff00");
  expect(copied()).toEqual(["#00ff00"]);
});
test("还没取过的只有图标；没放就不画", async () => {
  expect((await start([])).bar()).toEqual({ keep: true, tip: "点击取色" });
  expect((await start(["#ff8800"], false)).bar()).toBe(undefined);
});
test("中键再复制一次；右键挑一种写法复制", async () => {
  const { app, atlas, copied } = await start(["#ff8800", "#112233"]);
  await app.host.send("barMiddle", {} as never);
  const second = atlas.calls("menuBar.menu").at(-1).items.filter((one: any) => one.image)[1];
  expect([second.title, second.items.map((one: any) => one.note)]).toEqual(["#112233", ["HEX", "RGB", "HSL", "OKLCH", "SwiftUI"]]);
  await app.host.send("barItem", { id: second.items[1].id } as never);
  await app.waitUntil(() => copied().length === 2);
  expect(copied()).toEqual(["#ff8800", "rgb(17 34 51)"]);
});
