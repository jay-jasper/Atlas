import { type FakeOptions, fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

/** `bar` 是用户放没放图标。 */
async function start(options: FakeOptions = {}, bar = true) {
  const atlas = fake({ manifest, ...options });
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

const plan = (id: string, name: string, on = false) => ({ id, name, text: "127.0.0.1 a", on });
const names = (one: Awaited<ReturnType<typeof start>>) => one.atlas.calls<any>("system.setHosts").map((data) => data.plans.map((p: any) => p.name));

test("开着哪套写哪套；点一下全关，再点照原样打开", async () => {
  const one = await start({ ...keeps({ plans: [plan("a", "开发", true), plan("b", "测试", true), plan("c", "正式")] }), "system.setHosts": true });
  expect(one.shown()).toMatchObject({ parts: [{ icon: "assets/on.svg" }, { text: "开发 +1" }], tip: "已打开：开发、测试", keep: true });
  await one.run("toggle");
  expect(one.shown()).toEqual({ tip: "没有打开 Hosts 方案", keep: true });
  await one.run("toggle");
  expect(names(one)).toEqual([[], ["开发", "测试"]]);
  await one.pick("flip c");
  expect([names(one).at(-1), one.menu().filter((item: any) => item.on).length]).toEqual([["开发", "测试", "正式"], 3]);
});
test("没输密码就没有改，图标也不变；一套都没有就去新建，好几套没用过就去选", async () => {
  const one = await start({ ...keeps({ plans: [plan("a", "开发")] }), "system.setHosts": () => { throw new Error("failed:canceled"); } });
  await one.run("toggle");
  expect([names(one), one.shown().tip]).toEqual([[["开发"]], "没有打开 Hosts 方案"]);
  const empty = await start(keeps());
  await empty.run("toggle");
  const many = await start(keeps({ plans: [plan("a", "开发"), plan("b", "测试")] }));
  await many.run("toggle");
  expect([empty, many].map((each) => each.atlas.calls<any>("ui.open").map((data) => data.command))).toEqual([["edit"], ["list"]]);
});
test("没放图标就不说", async () => {
  const one = await start(keeps({ plans: [plan("a", "开发", true)] }), false);
  expect([one.atlas.calls("menuBar.set"), one.atlas.calls("menuBar.menu")]).toEqual([[], []]);
});
