import { expect, open, test } from "nsh/test";

async function start({ allowed = true, out = (): string => '"24 × 16"' } = {}) {
  const sent: any[] = [];
  const did: string[] = [];
  const state = { allowed };
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.toast": null, "ui.close": null, "settings.all": { unit: "pixels", lines: "none" },
    "clipboard.write": async ({ text }: any) => (did.push(`复制 ${text}`), null),
    "program.run": async ({ name, args }: any) => (did.push(`${name} ${args}`), { code: 0, out: out(), err: "" }),
    "program.start": async ({ name }: any) => { if (!state.allowed) throw new Error("denied"); did.push(name); return 1; },
    "program.write": async ({ text }: any) => (sent.push(JSON.parse(text)), true),
    "program.stop": async () => (did.push("停"), null),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 680, height: 430, host: { handlers } } as never);
  return { app, sent, did, state };
}

test("量完就复制，用设好的单位", async () => {
  const { app, did } = await start();
  await app.host.send("run", { command: "measure", input: null });
  await app.waitUntil(() => did.length === 2);
  expect(did).toEqual(["ruler pixels", "复制 24 × 16"]);
});
test("连着量了几段，一行一段一起复制；什么都没留就不碰剪贴板", async () => {
  let out = '"24 × 16\\n8 × 40"';
  const { app, did } = await start({ out: () => out });
  await app.host.send("run", { command: "measure", input: null });
  await app.waitUntil(() => did.length === 2);
  expect(did[1]).toBe("复制 24 × 16\n8 × 40");
  await app.waitUntil(() => JSON.stringify(app.host.calls().filter((one) => one.name === "ui.toast")).includes("已复制 2 段"));
  out = "null";
  await app.host.send("run", { command: "measure", input: null });
  await app.wait(80);
  expect(did.slice(2)).toEqual(["ruler pixels"]);
});
test("画参考框；换里面的线马上重画；一条命令收起", async () => {
  const { app, sent, did } = await start();
  await app.host.send("run", { command: "frame", input: null });
  await app.host.send("query", { text: "1200x600" } as never);
  await app.waitFor("1200x600");
  await app.host.send("act", { title: "画在屏幕上" } as never);
  await app.waitUntil(() => sent.length === 1);
  await app.host.send("settings", { unit: "pixels", lines: "thirds" } as never);
  await app.waitUntil(() => sent.length === 2);
  expect(sent).toEqual([{ ratio: 2, lines: "none" }, { ratio: 2, lines: "thirds" }]);
  await app.host.send("run", { command: "frame-off", input: null });
  await app.waitUntil(() => did.includes("停"));
  expect(did).toEqual(["aspect", "停"]);
});
test("第一次没启动起来，答应以后再试就好", async () => {
  const { app, sent, state } = await start({ allowed: false });
  await app.host.send("run", { command: "frame", input: null });
  await app.host.send("query", { text: "16:9" } as never);
  await app.waitFor("16:9");
  await app.host.send("act", { title: "画在屏幕上" } as never);
  await app.wait(50);
  state.allowed = true;
  await app.host.send("act", { title: "画在屏幕上" } as never);
  await app.waitUntil(() => sent.length === 1);
});
