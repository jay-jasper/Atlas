import { expect, open, test } from "nsh/test";

/** 全是假的：不读短信，也不碰剪贴板。 */
async function start(settings: Record<string, unknown>, answer: (minutes: number) => unknown = () => []) {
  const did: [string, any][] = [];
  const note = (name: string, run: (data: any) => unknown = () => true) => ({ [name]: async (data: any) => { did.push([name, data]); return run(data); } });
  const handlers = {
    "tool.ready": null, "ui.key": null, "ui.set": null, "settings.all": settings,
    ...note("ui.toast"), ...note("tool.problem"), ...note("job.stop"), ...note("messages.codes", ({ minutes }) => answer(minutes)), ...note("messages.onCode", () => null),
    ...note("clipboard.write"), ...note("notify.show"), ...note("text.insert", () => ({ copied: false })), ...note("system.guide"),
  };
  const app: any = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 680, height: 460, host: { handlers } } as never);
  await app.wait(80);
  const of = (name: string) => did.filter((one) => one[0] === name).map((one) => one[1]);
  const run = async (command: string) => { await app.host.send("run", { command, input: null }); await app.wait(80); };
  const say = async (what: object) => { await app.host.send("job", { id: of("messages.onCode").at(-1).job, what }); await app.wait(50); };
  return { app, of, run, say };
}
const locked = () => { throw new Error("system:disk"); };

test("填入最新的；没有就说一声；没权限就带去开", async () => {
  const one = { id: "1", code: "123456", from: "10690000", at: Date.now() };
  const good = await start({}, () => [one]);
  await good.run("paste");
  expect([good.of("messages.codes"), good.of("text.insert")]).toEqual([[{ minutes: 10 }], [{ text: "123456", secret: true, restore: true }]]);
  const none = await start({});
  await none.run("paste");
  expect([none.of("text.insert"), none.of("ui.toast")[0].failed]).toEqual([[], true]);
  const shut = await start({}, locked);
  await shut.run("paste");
  expect(shut.of("system.guide")).toEqual([{ what: "disk" }]);
  await shut.run("list");
  expect(shut.app.shows("text:请在系统设置的“完全磁盘访问权限”中允许 Atlas，才能读取短信")).toBe(true);
});
test("默认不听；打开以后一来就复制好，标成敏感的；关掉就停", async () => {
  const off = await start({ auto: false });
  expect(off.of("messages.onCode")).toEqual([]);
  const { app, of, say } = await start({ auto: true });
  expect(of("messages.onCode").length).toBe(1);
  await say({ say: { locked: true } });
  expect(of("tool.problem").at(-1).text).toContain("完全磁盘访问权限");
  await say({ say: { locked: false } });
  expect(of("tool.problem").at(-1).text).toBe(null);
  await say({ say: { code: { id: "2", code: "654321", from: "银行", at: 1 } } });
  expect(of("clipboard.write")).toEqual([{ text: "654321", secret: true }]);
  expect(of("notify.show").length).toBe(1);
  await app.host.send("settings", { auto: false });
  await app.wait(50);
  expect(of("job.stop").map((one) => one.id)).toEqual([of("messages.onCode")[0].job]);
});
test("听不下去了写在工具卡上，关掉再开重新听", async () => {
  const { app, of, say } = await start({ auto: true });
  await say({ ended: "failed:restarted" });
  expect(of("tool.problem").at(-1).text).toContain("关闭后重新打开");
  await app.host.send("settings", { auto: false });
  await app.host.send("settings", { auto: true });
  await app.wait(50);
  expect(of("messages.onCode").length).toBe(2);
});
