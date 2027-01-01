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

const made = (more: object = {}) => ({ path: "/图/新.jpg", size: 400_000, old: 1_000_000, width: 4, height: 3, ...more });
const files = { "files.info": ({ paths }: any) => paths.map((path: string) => ({ path, size: 1 })), "image.info": { width: 4, height: 3, count: 1 }, "image.thumb": "", "image.view": { path: "/held/a.jpg" }, handed: ["/图"] };

test("没做过的先打开窗口看，不动手", async () => {
  const one = await start({ ...keeps(), ...files, "image.make": made({ path: "/held/a.jpg" }) });
  await one.drop("/图/甲.png");
  expect([one.atlas.calls("ui.window"), one.atlas.calls<any>("image.make").filter((data) => data.beside)]).toEqual([[{ open: true }], []]);
});
test("做过的照上次的任务和设置做，打勾；选了替换原图也不替换", async () => {
  const one = await start({ ...keeps({ last: "shrink", shrink: { quality: "0.5", limit: "", replace: true } }), ...files, "image.make": made() });
  await one.drop("/图/甲.png", "/图/乙.jpg", "/图/说明.txt");
  await one.app.wait(100);
  const did = one.atlas.calls<any>("image.make");
  expect(did.map((data) => [data.beside, data.replace, data.quality])).toEqual([["/图/甲.png", undefined, 0.5], ["/图/乙.jpg", undefined, 0.5]]);
  expect(one.atlas.toasts()).toEqual(["已压缩 2 张图片，节省 1.2 MB，另有 1 个文件不支持"]);
  expect([one.atlas.calls("ui.window"), one.shown().parts]).toEqual([[], [{ symbol: "checkmark", color: "green" }]]);
  expect(one.atlas.calls<any>("menuBar.set").some((data) => data.parts?.[1]?.ring !== undefined)).toBe(true);
});
test("水印没写字、全不支持的，不乱做；没放图标就不画", async () => {
  const one = await start({ ...keeps({ last: "watermark" }), ...files, "image.make": made({ path: "/held/a.jpg" }) });
  await one.drop("/图/甲.png");
  expect(one.atlas.calls("ui.window")).toEqual([{ open: true }]);
  const none = await start({ ...keeps({ last: "convert" }), ...files, "image.make": made() }, false);
  await none.drop("/图/说明.txt");
  await none.drop("/图/甲.png");
  expect([none.atlas.toasts(), none.atlas.calls("menuBar.set")]).toEqual([["没有可以处理的图片", "已将 1 张图片转换为 JPG"], []]);
});
