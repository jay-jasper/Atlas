import { type FakeOptions, fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import { barNow, menuOf, withRecent } from "./bar";
import manifest from "./atlas.json";

/** `bar` 是用户放没放图标。 */
async function start(options: FakeOptions = {}, bar = true) {
  const atlas = fake({ manifest, "overlay.wall": null, ...options });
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

const web = (address: string) => ({ kind: "web" as const, address });
const film = { kind: "video" as const, address: "/影/海.mp4" };
const options = (more: object = {}) => ({ on: true, battery: true, items: { all: web("https://a.com/") }, ...more });
const walls = (one: Awaited<ReturnType<typeof start>>) => one.atlas.calls<any>("overlay.wall").map((data) => data.walls[0].url ?? data.walls[0].path);

test("点一下关掉，再点打开；右键换最近用过的", async () => {
  const one = await start({ ...keeps({ options: options(), recent: [web("https://a.com/"), film] }), handed: ["/影"] });
  expect([walls(one), one.shown()]).toEqual([["https://a.com/"], { parts: [{ icon: "assets/bar.svg" }], tip: "a.com" }]);
  await one.run("toggle");
  expect([one.shown().parts[1], one.atlas.calls("job.stop").length]).toEqual([{ symbol: "pause.fill" }, 1]);
  await one.pick("use /影/海.mp4");
  expect([walls(one).at(-1), one.shown().tip, one.menu().filter((item: any) => item.on).map((item: any) => item.title)]).toEqual(["/影/海.mp4", "海.mp4", ["海.mp4"]]);
});
test("没设过就去设置；没放图标就不说", async () => {
  const one = await start(keeps());
  await one.run("toggle");
  expect([one.atlas.calls<any>("ui.open").map((data) => data.command), one.shown().tip]).toEqual([["setup"], "尚未设置壁纸"]);
  const none = await start(keeps({ options: options() }), false);
  await none.run("toggle");
  expect([none.atlas.calls("menuBar.set"), none.atlas.calls("menuBar.menu")]).toEqual([[], []]);
});
test("放不出来变红；每块屏单独设过的，不给一下全换的那几项", () => {
  expect(barNow(options(), "无法打开网页")).toMatchObject({ alert: true, tip: "无法打开网页" });
  const ids = (items: object) => menuOf(options({ items }), [film]).flatMap((item) => (typeof item === "object" && item.id ? [item.id] : []));
  expect([ids({ all: film }), ids({ all: film, "2": film })]).toEqual([["use /影/海.mp4"], []]);
  expect(withRecent([web("a"), film], film)).toEqual([film, web("a")]);
});
