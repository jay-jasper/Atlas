import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";
import { barNow, tightest } from "./bar";
import type { Limit } from "./limits";

const PLACE = { icon: { x: 900, y: 0, width: 60, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } };
const H = 3_600_000;
const T = 1_000 * H;
const limit = (used: number, more: Partial<Limit> = {}): Limit => ({ who: "Claude", used, minutes: 300, resets: T + 2 * H, at: T, ...more });
/** 全是假的：不读记录，不碰 Claude Code 的设置。 */
async function start(placed = true, kept: Record<string, unknown> = {}) {
  const box: Record<string, unknown> = { pricedAt: Date.now(), ...kept };
  const atlas = fake({
    manifest, "files.list": [], "files.read": ({ path }: any) => ({ text: path.endsWith("claude-limits") ? `300 92 ${Math.round(Date.now() / 1000) + 3600} ${Math.round(Date.now() / 1000)}\n` : "" }), "files.makeDir": true, "files.write": true, "notify.show": true,
    "db.run": (steps: any[]) => steps.map(({ sql, params = [] }) => (sql.startsWith("SELECT value FROM saved") && params[0] in box ? [{ value: JSON.stringify(box[params[0]]) }] : [])),
  });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 600, host: atlas.host });
  await app.host.send("look", { chinese: true, bar: placed } as never);
  await app.wait(80);
  const send = async (name: string, data: object) => { await app.host.send(name, data as never); await app.wait(150); };
  return { app, atlas, send, bar: () => atlas.calls("menuBar.set").at(-1) };
}

test("没放到菜单栏：到点照常读，不画", async () => {
  const { atlas, send } = await start(false, { linked: true });
  await send("schedule", { id: "load" });
  expect([atlas.calls("widget.set").length > 0, atlas.calls("menuBar.set"), atlas.calls("menuBar.menu")]).toEqual([true, [], []]);
});
test("还没读过时不画；读到了画圆环，快满是红的，停了也留着", async () => {
  const { atlas, send, bar } = await start(true, { linked: true });
  expect(atlas.calls("menuBar.set")).toEqual([]);
  await send("schedule", { id: "load" });
  expect([bar().parts, bar().keep]).toEqual([[{ icon: "assets/bar.svg" }, { ring: 0.92, color: "red" }], true]);
  expect(bar().tip).toContain("Claude 每 5 小时  剩余 8%");
});
test("画最先会用完的那段；重置过的旧数不算，旧的写明几点", () => {
  const all = [limit(40), limit(75, { who: "Codex" }), limit(99, { resets: T - 1 })];
  expect(tightest(all, T)!.used).toBe(75);
  expect(barNow(all, T).small).toEqual({ ring: 0.75, color: "orange" });
  expect(barNow([limit(40)], T).small).toEqual({ ring: 0.4 });
  expect([barNow([limit(40)], T).tip!.includes("数据截至"), barNow([limit(40)], T + H).tip!.includes("数据截至")]).toEqual([false, true]);
  expect([barNow([limit(99, { resets: T - 1 })], T).parts, barNow([], T, "读不到").tip]).toEqual([undefined, "读不到"]);
});
test("小窗：额度、今天用了多少；没连上时有连接；右键刷新", async () => {
  const { app, atlas, send } = await start();
  await send("bar", PLACE);
  await app.waitFor("今天折合 $0，0 个 token");
  expect([app.shows("暂无额度信息"), app.shows("role:button[连接…]")]).toEqual([true, true]);
  const before = atlas.calls("files.list").length;
  await send("barItem", { id: "load" });
  expect(atlas.calls("files.list").length > before).toBe(true);
});
