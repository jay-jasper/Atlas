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
/** 先停着，由测试说做成什么样。 */
function held() {
  const all: { data: any; done: (made: unknown) => void }[] = [];
  return { all, answer: (data: any) => new Promise((resolve, reject) => void all.push({ data, done: (made) => (typeof made === "string" ? reject(new Error(made)) : resolve(made)) })) };
}

test("拖压缩包就解开：圆环，打勾，在访达中显示；没放图标就不画", async () => {
  for (const bar of [true, false]) {
    const work = held();
    const one = await start({ ...keeps(), "archive.unpack": work.answer, "files.reveal": true, handed: ["/包"] }, bar);
    await one.drop("/包/甲.zip");
    const { job } = (one.app.host.calls().find((call) => call.name === "archive.unpack")!.data as { job: string });
    await one.send("job", { id: job, what: { progress: 0.5 } });
    if (bar) expect(one.shown()).toMatchObject({ parts: [{ icon: "assets/bar.svg" }, { ring: 0.5 }], tip: "正在解压 甲.zip  50%" });
    work.all[0]!.done({ path: "/包/甲" });
    await one.app.wait(60);
    expect(one.atlas.calls("files.reveal")).toEqual([{ paths: ["/包/甲"] }]);
    if (bar) expect(one.shown().parts).toEqual([{ symbol: "checkmark", color: "green" }]);
    else expect(one.atlas.calls("menuBar.set")).toEqual([]);
  }
});
test("拖别的就打成一个包，格式用上次选的；混着压缩包也是打包", async () => {
  const one = await start({ ...keeps({ kind: "7z" }), "archive.pack": { path: "/包/甲.7z", size: 9 }, "files.reveal": true, handed: ["/包"] });
  await one.drop("/包/甲.txt", "/包/乙.zip");
  expect(one.atlas.calls("archive.pack")).toMatchObject([{ paths: ["/包/甲.txt", "/包/乙.zip"], kind: "7z", beside: "/包/甲.txt" }]);
  expect([one.atlas.calls("archive.unpack"), one.atlas.toasts()]).toEqual([[], ["已打包为 甲.7z"]]);
});
test("一个要密码的直接打开它；没做成的图标变红", async () => {
  const one = await start({ ...keeps(), "archive.unpack": ({ path }: any) => { throw new Error(path.includes("锁") ? "failed:password" : "failed:坏了"); }, handed: ["/包"] });
  await one.drop("/包/锁.zip");
  expect(one.atlas.calls("ui.open")).toMatchObject([{ command: "look", input: { files: ["/包/锁.zip"] } }]);
  await one.drop("/包/坏.zip");
  expect(one.shown().parts).toEqual([{ symbol: "exclamationmark.triangle", alert: true }]);
});
