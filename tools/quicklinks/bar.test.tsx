import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

const LINKS = [{ id: "a", name: "搜索", target: "https://a.com/?q={关键词}" }, { id: "b", name: "项目", target: "~/项目" }, { id: "c", name: "文档", target: "https://c.com" }];
async function start(bar = true, uses: Record<string, number> = { c: 2 }) {
  const kept: Record<string, unknown> = { links: LINKS, uses };
  const atlas = fake({ manifest, "links.visit": true, "db.run": (steps: { sql: string; params?: string[] }[]) => steps.map(({ sql, params = [] }) => {
    if (sql.startsWith("INSERT")) kept[params[0]!] = JSON.parse(params[1]!);
    return sql.startsWith("SELECT value") && kept[params[0]!] ? [{ value: JSON.stringify(kept[params[0]!]) }] : [];
  }) });
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 800, height: 440, host: atlas.host } as never);
  await app.host.send("look", { chinese: true, bar } as never);
  await app.wait(80);
  return { app, atlas, kept, menus: () => atlas.calls<{ items: any[] }>("menuBar.menu") };
}

test("右键列自己的链接，用得多的在前；要输入的带省略号；没放就不排", async () => {
  const { menus } = await start();
  expect(menus().at(-1)!.items.slice(0, 3).map((one) => [one.id, one.title, one.symbol])).toEqual([["go c", "文档", "globe"], ["go a", "搜索…", "globe"], ["go b", "项目", "folder"]]);
  expect((await start(false)).menus()).toEqual([]);
});
test("选一条就打开，记一次；要输入的先问", async () => {
  const { app, atlas, kept } = await start();
  await app.host.send("barItem", { id: "go b" } as never);
  await app.waitUntil(() => (kept.uses as Record<string, number>).b === 1);
  expect(kept.uses).toEqual({ b: 1, c: 2 });
  await app.host.send("barItem", { id: "go a" } as never);
  await app.waitUntil(() => atlas.calls("ui.open").length === 1);
  expect(atlas.calls("ui.open")[0]).toEqual({ command: "go", input: { id: "a" } });
  expect((kept.uses as Record<string, number>).a).toBe(undefined);
});
test("点开小窗列出来，点了就打开", async () => {
  const { app, atlas } = await start();
  await app.host.send("bar", { icon: { x: 900, y: 0, width: 30, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } } as never);
  await app.waitFor("role:button[项目]");
  await app.press("role:button[项目]");
  await app.waitUntil(() => atlas.calls("links.visit").length === 1);
});
