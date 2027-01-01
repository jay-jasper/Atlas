import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";
import { barNow, firstLine, fitsBar } from "./bar";

const DIR = "/Users/me/Atlas Scripts";
const TEXT: Record<string, string> = { "a.sh": "# @raycast.title 天气\n", "b.sh": "# @raycast.title 备份\n# @raycast.needsConfirmation true\n" };
/** 脚本是假的，不真的运行，由测试用 `finish` 说它输出了什么。 */
async function start(kept: Record<string, unknown>, { bar = true } = {}) {
  let going: { job: string; done: (done: object) => void } | undefined;
  const atlas = fake({
    manifest, "files.list": Object.keys(TEXT).map((name) => ({ path: `${DIR}/${name}`, name, folder: false, size: 9, added: 1, changed: 1 })),
    "files.read": ({ path }: { path: string }) => ({ text: TEXT[path.split("/").at(-1)!], sha256: path }),
    "selection.current": {}, "commands.save": true,
    "db.run": (steps: { sql: string; params?: string[] }[]) => steps.map(({ sql, params = [] }) => {
      if (sql.startsWith("INSERT")) kept[params[0]!] = JSON.parse(params[1]!);
      return sql.startsWith("SELECT value") && kept[params[0]!] ? [{ value: JSON.stringify(kept[params[0]!]) }] : [];
    }),
    "shell.script": ({ job }: { job: string }) => new Promise((done) => (going = { job, done })),
  });
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 800, height: 440, host: atlas.host } as never);
  await app.host.send("look", { chinese: true, bar } as never);
  await app.wait(100);
  const finish = async (say: { out?: string; err?: string }, code = 0) => {
    await app.waitUntil(() => going !== undefined);
    void app.host.send("job", { id: going!.job, what: { say } } as never); // 它要等脚本做完才算送到
    await app.wait(50);
    going!.done({ code, out: "", err: "" });
    going = undefined;
    await app.wait(100);
  };
  return { app, atlas, kept, finish, bar: () => atlas.calls("menuBar.set").at(-1) };
}
const TRUSTED = { trusted: { [`${DIR}/a.sh`]: `${DIR}/a.sh`, [`${DIR}/b.sh`]: `${DIR}/b.sh` } };
const BESIDE = { beside: { path: `${DIR}/a.sh`, title: "天气", text: "阴 18°", at: 1 } };

test("第一行有字的，太长截断；没成的不写旧的；要问要填的不能放", () => {
  expect([firstLine("\n\n  a b \nc"), firstLine(""), firstLine("很".repeat(30))]).toEqual(["a b", "", `${"很".repeat(24)}…`]);
  expect(barNow({ path: "", title: "天气", text: "阴", at: 1, failed: "没有网络" }, false)).toEqual({ keep: true, busy: false, tip: "天气\n没有网络", parts: [{ icon: "assets/bar.svg" }, { symbol: "exclamationmark.triangle" }] });
  const one = { type: "text", placeholder: "", encoded: false, options: [], optional: false };
  expect([fitsBar({ confirm: false, arguments: [] }), fitsBar({ confirm: true, arguments: [] }), fitsBar({ confirm: false, arguments: [one] })]).toEqual([true, false, false]);
});
test("默认不写；没放就不读脚本", async () => {
  expect((await start({ ...TRUSTED })).bar()).toEqual({ keep: true, busy: false, tip: "脚本" });
  const off = await start({ ...TRUSTED, ...BESIDE }, { bar: false });
  expect([off.bar(), off.atlas.calls("files.list")]).toEqual([undefined, []]);
});
test("中键重新运行挑好的那个：转着等，成了换字，没成画记号", async () => {
  const { app, bar, finish } = await start({ ...TRUSTED, ...BESIDE });
  expect(bar().parts[1]).toEqual({ text: "阴 18°" });
  await app.host.send("barMiddle", {} as never);
  await app.waitUntil(() => bar().busy);
  await finish({ out: "\n  晴 21°\n更多\n" });
  expect([bar().parts[1], bar().busy]).toEqual([{ text: "晴 21°" }, false]);
  await app.host.send("barMiddle", {} as never);
  await finish({ err: "没有网络\n" }, 1);
  expect([bar().parts[1], bar().tip]).toEqual([{ symbol: "exclamationmark.triangle" }, "天气\n没有网络"]);
});
test("还没挑的，中键只说怎么挑；改过的先给看内容，不运行", async () => {
  const none = await start({ ...TRUSTED });
  await none.app.host.send("barMiddle", {} as never);
  await none.app.waitUntil(() => none.atlas.toasts().length === 1);
  const changed = await start({ trusted: {}, ...BESIDE });
  await changed.app.host.send("barMiddle", {} as never);
  await changed.app.waitUntil(() => changed.atlas.calls("ui.open").length === 1);
  expect([changed.atlas.calls("ui.open")[0].command, changed.atlas.calls("shell.script"), none.atlas.calls("shell.script")]).toEqual(["review", [], []]);
});
test("右键和小窗列脚本，用得多的在前；在列表里挑了就放到菜单栏", async () => {
  const { app, atlas, kept, finish } = await start({ ...TRUSTED, uses: { [`${DIR}/b.sh`]: 3 } });
  expect(atlas.calls("menuBar.menu").at(-1).items.slice(0, 2).map((one: { title: string }) => one.title)).toEqual(["备份", "天气"]);
  await app.host.send("bar", { icon: { x: 900, y: 0, width: 30, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } } as never);
  await app.waitFor("role:button[天气]");
  await app.host.send("run", { command: "list", input: null } as never);
  await app.waitFor("天气");
  await app.host.send("query", { text: "天气" } as never);
  await app.host.send("act", { title: "在菜单栏显示输出" } as never);
  await finish({ out: "晴 21°\n" });
  expect((kept.beside as { text: string }).text).toBe("晴 21°");
  expect(atlas.calls("menuBar.place")).toEqual([{ which: "", on: true }]);
});
