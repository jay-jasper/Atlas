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

const MADE = { path: "/影/甲 已压缩.mp4", size: 1_000_000, old: 4_000_000 };

test("没做过、上次做的是 GIF，都先打开界面", async () => {
  for (const [last, command] of [["", "shrink"], ["gif", "gif"]]) {
    const one = await start({ ...keeps({ last }), handed: ["/影"] });
    await one.drop("/影/甲.mp4");
    expect([one.atlas.calls<any>("ui.open").map((data) => [data.command, data.input.files]), one.atlas.calls("media.convert")]).toEqual([[[command, ["/影/甲.mp4"]]], []]);
  }
});
test("压缩过的照上次的设置做，另起名字，打勾", async () => {
  const one = await start({ ...keeps({ last: "shrink", shrink: { job: "shrink", level: "0.03", limit: "8", height: "720", hevc: "h264" } }), "media.convert": MADE, handed: ["/影"] });
  await one.drop("/影/甲.mp4", "/影/说明.txt");
  expect(one.atlas.calls("media.convert")).toMatchObject([{ as: "mp4", level: 0.03, under: 8e6, height: 720, beside: "/影/甲.mp4", add: " 已压缩" }]);
  expect([one.shown().parts, one.atlas.toasts().length]).toEqual([[{ symbol: "checkmark", color: "green" }], 1]);
});
test("没做成的变红；不是视频就说一声；没放图标就不画", async () => {
  const one = await start({ ...keeps({ last: "shrink" }), "media.convert": () => { throw new Error("failed:坏了"); }, handed: ["/影"] });
  await one.drop("/影/甲.mov");
  expect(one.shown().parts).toEqual([{ symbol: "exclamationmark.triangle", alert: true }]);
  const none = await start({ ...keeps({ last: "shrink" }), "media.convert": MADE, handed: ["/影"] }, false);
  await none.drop("/影/说明.txt");
  await none.drop("/影/甲.mov");
  expect([none.atlas.toasts()[0], none.atlas.calls("menuBar.set")]).toEqual(["没有可以处理的视频", []]);
});
