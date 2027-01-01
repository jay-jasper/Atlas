import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

const note = (id: string, text: string, more: object = {}) => ({ id, text, pinned: 0, at: 1, gone: null, ...more });
async function start(bar: boolean, notes = [note("a", "# 买菜\n鸡蛋", { pinned: 1 }), note("b", "会议", { at: 9 })]) {
  const atlas = fake({ manifest, "db.run": (steps: { sql: string }[]) => steps.map(({ sql }) => (!sql.startsWith("SELECT") ? [] : sql.includes("max(at)") ? notes.slice(-1) : notes)) });
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 640, height: 400, host: atlas.host } as never);
  await app.host.send("look", { chinese: true, bar } as never);
  await app.wait(80);
  return { app, atlas };
}
test("右键列最近几条，选了就打开；中键打开最近的；没放就不排", async () => {
  const { app, atlas } = await start(true);
  const items = atlas.calls("menuBar.menu").at(-1).items;
  expect(items.filter((one: any) => one.id).map((one: any) => [one.id, one.title, one.symbol])).toEqual([["open a", "买菜", "pin"], ["open b", "会议", "doc"]]);
  await app.host.send("barItem", { id: "open a" } as never);
  await app.host.send("barMiddle", {} as never);
  await app.waitUntil(() => atlas.calls("ui.open").length === 2);
  expect(atlas.calls("ui.open").map((one) => one.input)).toEqual([{ id: "a" }, { id: "b" }]);
  expect((await start(false)).atlas.calls("menuBar.menu")).toEqual([]);
});
test("一条都没有时，中键新建", async () => {
  const { app, atlas } = await start(true, []);
  await app.host.send("barMiddle", {} as never);
  await app.waitUntil(() => atlas.calls("ui.open").length === 1);
  expect(atlas.calls("ui.open")).toEqual([{ command: "write", input: {} }]);
});
