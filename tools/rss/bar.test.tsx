import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";
import { barNow } from "./bar";

const ENTRY = { feed: "https://a.com", id: "1", title: "一篇", link: "https://a.com/1", body: "", full: null, at: 1, read: 0, star: 0, source: "甲站" };
async function start(bar: boolean, feeds: object[] = [{ url: "https://a.com", title: "甲站", site: "", etag: "", modified: "", failed: null }], count = 3) {
  const atlas = fake({ manifest, settings: { every: 30 }, "schedule.done": null, "net.page": () => { throw new Error("failed:timeout"); },
    "db.run": (steps: { sql: string }[]) => steps.map(({ sql }) => (sql.startsWith("SELECT * FROM feeds") ? feeds : sql.startsWith("SELECT COUNT") ? [{ n: count }] : sql.startsWith("SELECT e.*") && count ? [ENTRY] : [])) });
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 800, height: 440, host: atlas.host } as never);
  await app.host.send("look", { chinese: true, bar } as never);
  await app.wait(80);
  return { app, atlas, bars: () => atlas.calls("menuBar.set") };
}

test("写几篇未读，太多写 99+；没更新成的在提示里说", () => {
  expect(barNow({ count: 3, failed: 1, feeds: 2 })).toEqual({ keep: true, tip: "3 篇未读\n1 个订阅未能更新", parts: [{ icon: "assets/bar.svg" }, { text: "3", wide: "88" }] });
  expect((barNow({ count: 300, failed: 0, feeds: 2 }).parts![1] as { text: string }).text).toBe("99+");
  expect([barNow({ count: 0, failed: 0, feeds: 2 }).parts, barNow({ count: 0, failed: 0, feeds: 0 }).tip]).toEqual([undefined, "还没有订阅，点击添加"]);
});
test("放了才画，停了也留着；没放不画", async () => {
  const on = await start(true);
  expect([on.bars().at(-1).parts[1].text, on.bars().at(-1).keep]).toEqual(["3", true]);
  expect((await start(false)).bars()).toEqual([]);
});
test("点开列最新的几篇，点了看正文；右键立即更新", async () => {
  const { app, atlas } = await start(true);
  await app.host.send("bar", { icon: { x: 900, y: 0, width: 30, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } } as never);
  await app.waitFor("3 篇未读");
  await app.press("role:button[一篇]");
  await app.waitUntil(() => atlas.calls("ui.open").length === 1);
  expect(atlas.calls("ui.open")[0]).toEqual({ command: "read", input: { id: JSON.stringify(["https://a.com", "1"]) } });
  await app.host.send("barItem", { id: "refresh" } as never);
  await app.waitUntil(() => atlas.calls("net.page").length === 1);
});
