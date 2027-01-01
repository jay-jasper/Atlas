import { expect, open, test } from "nsh/test";

const TWO = { unit: "pixels", sizes: [{ width: 24, height: 16 }, { width: 12.5, height: 40 }] };
async function start({ allowed = true, found = (): object | null => ({ ...TWO, sizes: TWO.sizes.slice(0, 1) }) } = {}) {
  const did: [string, unknown?][] = [];
  const state = { allowed, job: "" };
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.toast": null, "ui.close": null, "settings.all": { unit: "pixels", lines: "none" },
    "clipboard.write": async ({ text }: any) => (did.push(["复制", text]), null),
    "screen.measure": async ({ unit }: any) => (did.push(["量", unit]), found()),
    "screen.guides": async ({ job, ...look }: any) => { if (!state.allowed) throw new Error("denied:overlay"); state.job = job; did.push(["画", look]); return null; },
    "job.tell": async ({ data }: any) => (did.push(["换", data]), true),
    "job.stop": async () => (did.push(["收"]), null),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 680, height: 430, host: { handlers } } as never);
  const run = (command: string) => app.host.send("run", { command, input: null });
  const draw = async (ratio: string) => {
    await run("frame");
    await app.host.send("query", { text: ratio } as never);
    await app.waitFor(ratio);
    await app.host.send("act", { title: "显示在屏幕上" } as never);
    await app.wait(50);
  };
  return { app, did, state, run, draw };
}

test("量完就复制，用设好的单位", async () => {
  const { app, did, run } = await start();
  await run("measure");
  await app.waitUntil(() => did.length === 2);
  expect(did).toEqual([["量", "pixels"], ["复制", "24 × 16"]]);
});
test("连着量了几段，一行一段一起复制；什么都没留就不碰剪贴板", async () => {
  let found: object | null = TWO;
  const { app, did, run } = await start({ found: () => found });
  await run("measure");
  await app.waitUntil(() => did.length === 2);
  expect(did[1]).toEqual(["复制", "24 × 16\n12.5 × 40"]);
  await app.waitUntil(() => JSON.stringify(app.host.calls().filter((one) => one.name === "ui.toast")).includes("已复制 2 段"));
  for (found of [null, { unit: "points", sizes: [] }]) await run("measure");
  await app.wait(80);
  expect(did.slice(2)).toEqual([["量", "pixels"], ["量", "pixels"]]);
});
test("画参考框；换比例、换里面的线都在原来那个上换；一条命令收起", async () => {
  const { app, did, run, draw } = await start();
  await draw("1200x600");
  await app.host.send("settings", { unit: "pixels", lines: "thirds" } as never);
  await app.waitUntil(() => did.length === 2);
  await draw("1:1");
  await run("frame-off");
  await app.waitUntil(() => did.length === 4);
  expect(did).toEqual([["画", { ratio: 2, lines: "none" }], ["换", { ratio: 2, lines: "thirds" }], ["换", { ratio: 1, lines: "thirds" }], ["收"]]);
});
test("第一次没画出来，答应以后再试就好；Atlas 那边停了，再画是新的", async () => {
  const { app, did, state, draw } = await start({ allowed: false });
  await draw("16:9");
  state.allowed = true;
  await draw("16:9");
  await app.host.send("job", { id: state.job, what: { ended: "failed:restarted" } } as never);
  await draw("16:9");
  expect(did.map(([what]) => what)).toEqual(["画", "画"]);
});
