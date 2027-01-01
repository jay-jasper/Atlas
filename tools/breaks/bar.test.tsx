import { type FakeOptions, fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import { barNow } from "./bar";
import { fresh } from "./clock";
import manifest from "./atlas.json";

/** `bar` 是用户放没放图标。 */
async function start(options: FakeOptions = {}, bar = true) {
  const atlas = fake({ manifest, "system.idle": 0, "system.busy": null, ...options });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 600, host: { ...atlas.host, params: { chinese: true, bar } } } as never);
  const send = async (name: string, data: unknown = null) => { await app.host.send(name, data as never); await app.wait(60); };
  /** 图标和菜单最后是什么样。 */
  const shown = () => atlas.calls("menuBar.set").at(-1);
  const menu = () => atlas.calls("menuBar.menu").at(-1)?.items;
  await app.wait(60);
  return { app, atlas, send, shown, menu, drop: (...files: string[]) => send("barDrop", { which: "", files }), pick: (id: string) => send("barItem", { which: "", id }), run: (command: string) => send("run", { command, input: null }) };
}
/** 假的数据库：只认 `saved` 这张表。 */
const keeps = (first: Record<string, unknown> = {}) => {
  const all = new Map(Object.entries(first).map(([name, value]) => [name, JSON.stringify(value)]));
  return { "db.run": (steps: { sql: string; params?: string[] }[]) => steps.map(({ sql, params = [] }) => {
    if (sql.startsWith("INSERT")) all.set(params[0]!, params[1]!);
    return sql.startsWith("SELECT") && all.has(params[0]!) ? [{ value: all.get(params[0]!) }] : [];
  }) };
};

const RULES = { on: true, every: 1500, length: 20, focusing: false };

test("写着还有几分钟；快到了、在休息、关着、在忙，各有各的样子", () => {
  const seen = [{}, { worked: 1470 }, { resting: 5 }, { held: true, worked: 1440 }].map((more) => barNow({ ...fresh(0), ...more }, RULES));
  expect(seen.map((one) => one.tip)).toEqual(["25 分钟后休息", "不到 1 分钟后休息", "正在休息", "正在通话、录屏、全屏或专注，稍后再提醒"]);
  expect([seen[0]!.parts![1], seen[0]!.small, seen[3]!.parts!.length]).toEqual([{ text: "25 分", wide: "00 分" }, { text: "25" }, 1]);
  expect(barNow(fresh(0), { ...RULES, on: false }).parts).toEqual([{ symbol: "eye.slash" }]);
});
test("推迟是往后加；关掉提醒以后不再写时间，推迟变灰", async () => {
  const one = await start(keeps());
  expect(one.shown().tip).toBe("25 分钟后休息");
  await one.pick("later 15");
  expect(one.shown().tip).toBe("40 分钟后休息");
  await one.run("toggle");
  expect([one.shown().tip, one.menu().filter((item: any) => item.off).length]).toEqual(["休息提醒已关闭", 3]);
  await one.pick("later 5");
  expect(one.shown().tip).toBe("休息提醒已关闭");
});
test("没放图标就不说", async () => {
  const one = await start(keeps(), false);
  await one.run("toggle");
  expect([one.atlas.calls("menuBar.set"), one.atlas.calls("menuBar.menu")]).toEqual([[], []]);
});
