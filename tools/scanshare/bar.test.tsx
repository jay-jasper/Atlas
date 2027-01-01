import { type FakeOptions, fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

/** `bar` 是用户放没放图标。 */
async function start(options: FakeOptions = {}, bar = true) {
  const atlas = fake({ manifest, "vision.makeCode": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", ...options });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 600, host: { ...atlas.host, params: { chinese: true, bar } } } as never);
  const send = async (name: string, data: unknown = null) => { await app.host.send(name, data as never); await app.wait(60); };
  /** 图标和菜单最后是什么样。 */
  const shown = () => atlas.calls("menuBar.set").at(-1);
  const menu = () => atlas.calls("menuBar.menu").at(-1)?.items;
  await app.wait(60);
  return { app, atlas, send, shown, menu, drop: (...files: string[]) => send("barDrop", { which: "", files }), pick: (id: string) => send("barItem", { which: "", id }), run: (command: string) => send("run", { command, input: null }) };
}

async function opened(bar = true) {
  let job = "";
  const one = await start({ "share.open": (data: any) => void (job = data.job), "share.offer": [], handed: ["/图"] }, bar);
  return { ...one, says: (say: object) => one.send("job", { id: job, what: { say } }), ends: () => one.send("job", { id: job, what: { ended: "failed:restarted" } }) };
}
const page = { link: "http://10.0.0.2/x", address: "10.0.0.2", others: [] };

test("拖上来就打开窗口给手机；窗口开着再拖，还是同一个网页", async () => {
  const one = await opened();
  await one.drop("/图/甲.png");
  await one.says(page);
  await one.drop("/图/乙.png");
  expect(one.atlas.calls("share.open").length).toBe(1);
  expect(one.atlas.calls<any>("share.offer").flatMap((data) => data.paths ?? [])).toEqual(["/图/甲.png", "/图/乙.png"]);
});
test("传的时候画圆环，传完打勾；断了不打勾；没放图标就不说", async () => {
  const one = await opened();
  await one.drop("/图/甲.png");
  await one.says({ moving: 1, name: "甲.png", at: 0.4, sending: true });
  expect(one.shown()).toEqual({ parts: [{ icon: "assets/bar.svg" }, { ring: 0.4 }], tip: "正在传输 40%" });
  await one.says({ moved: 1 });
  expect(one.shown()).toEqual({});
  await one.says({ moving: 2, name: "乙.png", at: 1, sending: false });
  await one.says({ moved: 2 });
  expect(one.shown().parts).toEqual([{ symbol: "checkmark", color: "green" }]);
  await one.says({ moving: 3, name: "丙.png", at: 0.2, sending: false });
  await one.ends();
  expect(one.shown()).toEqual({});
  const none = await opened(false);
  await none.drop("/图/甲.png");
  await none.says({ moving: 1, name: "甲.png", at: 0.4, sending: true });
  expect(none.atlas.calls("menuBar.set")).toEqual([]);
});
