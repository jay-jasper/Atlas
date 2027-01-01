import { type FakeOptions, fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import { barNow } from "./bar";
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

test("没放图标就不算；放了写着几件，不知道时不写数字", async () => {
  let job = "";
  const none = await start({ "shelf.open": (data: any) => void (job = data.job) }, false);
  await none.send("job", { id: job, what: { say: { count: 2 } } });
  expect(none.atlas.calls("menuBar.set")).toEqual([]);
  expect([null, 0, 3, 120].map((n) => { const { parts, tip } = barNow(n); return [parts!.slice(1).map((one) => (one as { text: string }).text), tip]; }))
    .toEqual([[[], "暂存架"], [[], "架子是空的"], [["3"], "架子上有 3 件"], [["99+"], "架子上有 120 件"]]);
});
test("说了几件就写几件，断了就不写；拖来的放进架子", async () => {
  let job = "";
  const one = await start({ "shelf.open": (data: any) => void (job = data.job), handed: ["/图"] });
  expect(one.shown()).toMatchObject({ tip: "暂存架" });
  await one.send("job", { id: job, what: { say: { count: 2 } } });
  expect(one.shown().parts[1]).toEqual({ text: "2", wide: "0" });
  await one.drop("/图/甲.png", "/图/乙.png");
  expect(one.atlas.calls("shelf.add")).toEqual([{ paths: ["/图/甲.png", "/图/乙.png"], text: "" }]);
  await one.send("job", { id: job, what: { ended: "failed:restarted" } });
  expect(one.shown()).toEqual({ parts: [{ icon: "assets/bar.svg" }], tip: "暂存架" });
});
