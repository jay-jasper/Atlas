import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";
import { inOrder } from "./bar";

async function start(placed = true) {
  let id = "";
  const atlas = fake({
    manifest, "audio.apps": [{ id: "a.music", name: "音乐", playing: true }, { id: "a.call", name: "会议", playing: false }], "speech.languages": [{ id: "fr-FR", name: "法语" }, { id: "en-US", name: "英语" }],
    "overlay.captions": (data: any) => { id = data.job; return null; }, "job.tell": true,
  });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 440, host: atlas.host });
  await app.host.send("look", { chinese: true, bar: placed } as never);
  await app.wait(80);
  const send = async (name: string, data: object) => { await app.host.send(name, data as never); await app.wait(80); };
  const menu = (title: string) => (atlas.calls("menuBar.menu").at(-1)?.items as any[]).find((one) => one.title === title);
  return { atlas, ended: (why: string) => send("job", { id, what: { ended: why } }), run: (command: string, text?: string) => send("run", { command, input: text === undefined ? null : { text } }), bar: () => atlas.calls("menuBar.set").at(-1), menu };
}
const on = (group: any) => group.items.filter((one: any) => one.on).map((one: any) => one.title);

test("没放到菜单栏：不画，也不问语言和应用", async () => {
  const { atlas } = await start(false);
  expect(["menuBar.set", "menuBar.menu", "audio.apps", "speech.languages"].flatMap((name) => atlas.calls(name))).toEqual([]);
});
test("点一下打开，图标变实心，再点关掉；听不下去了也变回来", async () => {
  const { atlas, run, ended, bar } = await start();
  expect(bar().parts).toBe(undefined);
  await run("toggle");
  expect(bar().parts).toEqual([{ icon: "assets/bar-on.svg" }]);
  await run("toggle");
  expect(bar().parts).toBe(undefined);
  await run("toggle");
  await ended("gone:audio.app");
  expect([bar().parts, atlas.toasts().length]).toEqual([undefined, 1]);
});
test("右键换译文当场换，换语言重新听；选着的打勾，没出声的应用不列", async () => {
  const { atlas, run, menu } = await start();
  await run("toggle");
  expect([on(menu("译文语言")), on(menu("文字大小")), menu("声音来源").items.map((one: any) => one.title)]).toEqual([["简体中文"], ["中"], ["电脑的所有声音", "麦克风", "音乐"]]);
  await run("pick", "to ");
  await run("pick", "size 30");
  expect([atlas.calls("job.tell").at(-1).data, on(menu("译文语言")), atlas.calls("overlay.captions").length]).toEqual([{ to: "", size: 30 }, ["不翻译"], 1]);
  await run("pick", "language fr-FR");
  expect([atlas.calls("overlay.captions").length, atlas.calls("overlay.captions").at(-1).language]).toEqual([2, "fr-FR"]);
});
test("常用的语言在前", () => {
  expect(inOrder(["fr-FR", "ja-JP", "zh-CN"].map((id) => ({ id, name: id }))).map((one) => one.id)).toEqual(["zh-CN", "ja-JP", "fr-FR"]);
});
