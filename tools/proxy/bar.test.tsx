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

const off = { on: false, host: "", port: 0 };
const none = { service: "Wi-Fi", http: off, https: off, socks: off, pac: { on: false, url: "" } };
const at = (port: number) => ({ ...none, http: { on: true, host: "127.0.0.1", port }, https: { on: true, host: "127.0.0.1", port } });
const plan = (id: string, name: string, http: number) => ({ id, name, host: "127.0.0.1", http, socks: 0, pac: "", skip: [] });
const two = keeps({ plans: [plan("a", "公司", 7890), plan("b", "家里", 1080)], last: "a" });
const answers = { "net.probe": true, "system.setProxy": ({ http }: any) => (http ? at(http) : none) };

test("没用过不去读，也不写状态；没放图标什么都不说", async () => {
  const one = await start({ ...two, ...answers });
  expect([one.atlas.calls("system.proxy"), one.shown()]).toEqual([[], {}]);
  const bare = await start({ ...two, ...answers, "system.proxy": none }, false);
  await bare.run("toggle");
  expect([bare.atlas.calls("menuBar.set"), bare.atlas.calls("menuBar.menu")]).toEqual([[], []]);
});
test("点一下打开上次的，写着名字；右键换一个、直连", async () => {
  const one = await start({ ...two, ...answers, "system.proxy": none });
  await one.run("toggle");
  expect(one.shown()).toMatchObject({ parts: [{ icon: "assets/on.svg" }, { text: "公司" }], small: { icon: "assets/on.svg" }, keep: true });
  await one.pick("use b");
  expect([one.shown().parts[1], one.menu().filter((item: any) => item.on).map((item: any) => item.title)]).toEqual([{ text: "家里" }, ["家里"]]);
  await one.pick("direct");
  expect([one.shown().parts, one.shown().tip.startsWith("代理已关闭")]).toEqual([undefined, true]);
});
test("代理没有响应就走原来的询问，取消了不换；读不到就说读不到", async () => {
  const one = await start({ ...two, ...answers, "net.probe": false, "ui.ask": 2, "system.proxy": none });
  await one.pick("use a");
  expect([one.atlas.calls("ui.ask").length, one.atlas.calls("system.setProxy")]).toEqual([1, []]);
  one.atlas.answer("system.proxy", () => { throw new Error("failed:没有网络"); });
  await one.run("toggle");
  expect([one.shown().parts, one.shown().tip.startsWith("无法读取代理设置")]).toEqual([undefined, true]);
});
test("列表里没有的代理不写名字", async () => {
  const one = await start({ ...two, ...answers, "system.proxy": at(9999) });
  await one.run("list");
  expect([one.shown().parts.length, one.shown().tip.includes("127.0.0.1:9999，不在列表中")]).toEqual([1, true]);
});
