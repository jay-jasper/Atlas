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

/** 用过一次的：程序开着，`says` 是它说的话。 */
async function going(bar = true) {
  const one = await start({ ...keeps({ used: true }), "program.start": 7, "program.write": true, "notify.show": true, handed: ["/图"] }, bar);
  return { ...one, says: (line: object) => one.send("program.line", { id: 7, line: JSON.stringify(line) }) };
}
const asks = { incoming: "in-1", from: "小明", count: 2, size: 2000, names: ["a", "b"], words: null };
test("没用过就不开程序，也没放图标时什么都不说", async () => {
  const one = await start({}, false);
  expect([one.atlas.calls("program.start"), one.atlas.calls("menuBar.set"), one.atlas.calls("menuBar.menu")]).toEqual([[], [], []]);
});
test("点开选设备，拖来的带过去", async () => {
  const one = await start({ handed: ["/图"] });
  await one.send("bar", { which: "", icon: {}, screen: {} });
  await one.drop("/图/甲.png");
  expect(one.atlas.calls("ui.open")).toMatchObject([{ command: "list" }, { command: "list", input: { files: ["/图/甲.png"] } }]);
  expect(one.shown()).toEqual({});
});
test("有人想发来时橙色，点开就是那一件；答应以后画圆环，收完打勾", async () => {
  const one = await going();
  await one.says(asks);
  expect([one.shown(), one.menu()[0].command]).toEqual([{ parts: [{ icon: "assets/bar.svg", color: "orange" }], tip: "小明 想向你发送内容，点击查看" }, "answer"]);
  await one.send("bar", { which: "", icon: {}, screen: {} });
  expect(one.atlas.calls<any>("ui.open").at(-1).command).toBe("answer");
  await one.run("answer");
  await one.send("act", { title: "接收" });
  await one.says({ progress: "in-1", at: 0.5, text: "" });
  expect([one.shown(), one.menu().map((item: any) => item.id).filter(Boolean)]).toEqual([{ parts: [{ icon: "assets/bar.svg" }, { ring: 0.5 }], tip: "正在传输 50%" }, ["cancel"]]);
  await one.says({ received: "in-1", from: "小明", files: ["/图/a", "/图/b"] });
  expect(one.shown().parts).toEqual([{ symbol: "checkmark", color: "green" }]);
});
test("对方取消了、程序断了，都回到只有图标；没放图标就不说", async () => {
  const one = await going();
  await one.says(asks);
  await one.says({ gone: "in-1", text: "小明取消了" });
  expect(one.shown()).toEqual({});
  await one.says({ progress: "out-1", at: 0.2, text: "" });
  await one.pick("cancel");
  expect(JSON.stringify(one.atlas.calls("program.write").at(-1))).toContain("out-1");
  await one.send("program.end", { id: 7, code: 1, err: "" });
  expect(one.shown()).toEqual({});
  const none = await going(false);
  await none.says(asks);
  expect([none.atlas.calls("menuBar.set"), none.atlas.calls("menuBar.menu")]).toEqual([[], []]);
});
