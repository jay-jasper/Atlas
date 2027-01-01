import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

const ICON = { icon: "assets/bar.svg" };
async function start(placed = true) {
  let id = "";
  const held: unknown[] = []; // 一直念着：没人拿着的会被当成断了
  const atlas = fake({
    manifest, "selection.current": { text: "第一句。第二句。第三句。第四句。" }, "language.sentences": ({ text }: any) => text.match(/[^。]+。/g).map((one: string) => ({ text: one, language: "zh-Hans" })),
    "speech.say": ({ job }: any) => { id = job; return new Promise((done) => { held.push(done); }); },
  });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 440, host: atlas.host });
  await app.host.send("look", { chinese: true, bar: placed } as never);
  await app.wait(80);
  const send = async (name: string, data: object) => { await app.host.send(name, data as never); await app.wait(80); };
  return { atlas, send, run: (command: string, text?: string) => send("run", { command, input: text === undefined ? null : { text } }), line: (at: number) => send("job", { id, what: { say: { at } } }), bar: () => atlas.calls("menuBar.set").at(-1), menu: () => atlas.calls("menuBar.menu").at(-1).items as any[] };
}

test("没放到菜单栏：朗读时也不画", async () => {
  const { atlas, run } = await start(false);
  await run("read");
  expect([atlas.calls("menuBar.set"), atlas.calls("menuBar.menu")]).toEqual([[], []]);
});
test("点一下念选中的，圆环跟着走；中键暂停再接着，再点停下", async () => {
  const { atlas, send, run, line, bar } = await start();
  await send("barMiddle", {});
  expect(bar().parts).toBe(undefined);
  await run("press");
  await line(2);
  expect([bar().parts, bar().small]).toEqual([[ICON, { ring: 0.5 }], { ring: 0.5 }]);
  await send("barMiddle", {});
  expect([bar().parts[0], bar().small]).toEqual([{ symbol: "pause" }, { symbol: "pause" }]);
  await send("barMiddle", {});
  expect(atlas.calls("speech.say").map((one) => one.from)).toEqual([0, 2]);
  await run("press");
  expect([bar().parts, atlas.calls("speech.say").length]).toEqual([undefined, 2]);
});
test("右键换语速，从这一句接着念；念着时多出暂停、停止和跳一句", async () => {
  const { atlas, send, run, line, menu } = await start();
  expect(menu().some((one) => one.command === "stop")).toBe(false);
  await run("press");
  await line(1);
  await run("speed", "1.5");
  await run("speed", "99");
  expect(atlas.calls("speech.say").map((one) => [one.from, one.speed])).toEqual([[0, 1], [1, 1.5]]);
  expect([menu().find((one) => one.title === "语速").items.filter((one: any) => one.on).map((one: any) => one.title), menu().some((one) => one.command === "stop")]).toEqual([["1.5×"], true]);
  await send("barItem", { id: "skip 1" });
  expect(atlas.calls("speech.say").at(-1).from).toBe(2);
});
