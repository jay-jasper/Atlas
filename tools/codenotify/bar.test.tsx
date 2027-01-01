// 账号指到本机一个不通的端口：不真的去问 GitHub，正好看问不到时怎样。
import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";
import { barNow } from "./bar";
import type { Row, Why } from "./source";

const row = (why: Why, n = 1): Row => ({ id: `a ${why} ${n}`, why, title: `第 ${n} 个`, place: "a/b #1", link: `https://a.b/${n}`, at: "2027-01-01" });
async function start(kept: Record<string, unknown>, bar = true) {
  const atlas = fake({ manifest, "db.run": (steps: { sql: string; params?: string[] }[]) => steps.map(({ sql, params = [] }) => (sql.startsWith("SELECT value") && kept[params[0]!] ? [{ value: JSON.stringify(kept[params[0]!]) }] : [])), "schedule.done": null });
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 800, height: 440, host: atlas.host } as never);
  await app.host.send("look", { chinese: true, bar } as never);
  await app.wait(50);
  return { app, atlas, bars: () => atlas.calls("menuBar.set") };
}
const BROKEN = { accounts: [{ id: "a", kind: "gitlab", base: "http://127.0.0.1:1", token: "t" }] };

test("写有几条，构建失败才变红；没读到的不当成没事", () => {
  const two = barNow([row("review"), row("mention")], [], 1);
  expect([two.parts![1], two.alert, two.tip, two.keep]).toEqual([{ text: "2", wide: "88" }, false, "等你评审  1\n提到你  1", true]);
  expect(barNow([row("failed")], [], 1).alert).toBe(true);
  expect(barNow([], [], 1)).toEqual({ keep: true, tip: "没有需要处理的" });
  expect(barNow([], ["GitHub：无法连接"], 1)).toEqual({ keep: true, tip: "GitHub：无法连接", parts: [{ icon: "assets/bar.svg" }, { symbol: "exclamationmark.triangle" }] });
  expect((barNow(Array.from({ length: 120 }, (_, n) => row("mention", n)), [], 1).parts![1] as { text: string }).text).toBe("99+");
  expect(barNow([], [], 0).parts).toBe(undefined);
});
test("叫醒以后才画；没放的不画；问不到时画记号，旧的不算", async () => {
  const on = await start({ ...BROKEN, rows: { a: [row("failed")] } });
  expect(on.bars()).toEqual([]); // 图标上还留着上次的，没问过不盖掉
  await on.app.host.send("schedule", { id: "load" } as never);
  await on.app.waitUntil(() => on.atlas.calls("schedule.done").length === 1);
  expect(on.bars().at(-1).parts[1]).toEqual({ symbol: "exclamationmark.triangle" });
  const off = await start(BROKEN, false);
  await off.app.host.send("schedule", { id: "load" } as never);
  await off.app.waitUntil(() => off.atlas.calls("schedule.done").length === 1);
  expect(off.bars()).toEqual([]);
});
test("点开列出来，点一条就在浏览器里打开；没有账号就请他添加", async () => {
  const click = { icon: { x: 900, y: 0, width: 30, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } };
  const some = await start({ ...BROKEN, rows: { a: [row("failed")] } });
  await some.app.host.send("bar", click as never);
  await some.app.waitFor("role:button[第 1 个]");
  await some.app.press("role:button[第 1 个]");
  await some.app.waitUntil(() => some.atlas.calls("links.open").length === 1);
  const none = await start({});
  await none.app.host.send("bar", click as never);
  await none.app.press("role:button[添加账号]");
  await none.app.waitUntil(() => none.atlas.calls("ui.open").length === 1);
  expect(none.atlas.calls("ui.open")[0].command).toBe("account");
});
