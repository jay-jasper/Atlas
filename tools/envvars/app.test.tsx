import { expect, open, test } from "nsh/test";

const NOW = {
  file: "~/.zshrc", unset: ["OLD"], drop: [],
  vars: [{ name: "EDITOR", value: "vim", from: "~/.zshrc:1", mine: false }, { name: "FAKE_TOKEN", secret: true, from: "~/.zshrc:2", mine: false }],
  path: [{ dir: "/假的/bin", there: false, twice: false, mine: true }],
};
/** 全是假的：不读也不改启动文件。 */
async function start(command: string, input: object | null = null) {
  const did: [string, any][] = [];
  const note = (name: string, run: () => unknown = () => true) => ({ [name]: async ({ job, ...data }: any) => { did.push([name, data]); return run(); } });
  const handlers = {
    "tool.ready": null, "ui.key": null, "ui.toast": null, "settings.all": {}, "job.stop": null, "ui.progress": null,
    ...note("ui.set"), ...note("ui.open"), ...note("shell.env", () => NOW), ...note("shell.setEnv"), ...note("shell.showEnv"), ...note("shell.copyEnv"), ...note("clipboard.write"),
  };
  const app: any = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 680, height: 460, host: { handlers } } as never);
  await app.wait(50);
  await app.host.send("run", { command, input });
  await app.wait(100);
  const of = (name: string) => did.filter((one) => one[0] === name).map((one) => one[1]);
  const act = async (title: string) => {
    await app.host.send("act", { title });
    await app.wait(80);
  };
  return { app, of, act };
}

test("像密钥的只看得到名字；复制和看原文都由 Atlas 做", async () => {
  const { app, of, act } = await start("vars");
  expect([app.shows("text:EDITOR=vim"), app.shows("text:FAKE_TOKEN=••••••••"), app.shows("text:OLD（已移除）")]).toEqual([true, true, true]);
  await app.host.send("query", { text: "token" });
  await app.wait(80);
  await act("复制值");
  await act("显示值");
  expect([of("shell.copyEnv"), of("shell.showEnv"), of("clipboard.write")]).toEqual([[{ name: "FAKE_TOKEN" }], [{ name: "FAKE_TOKEN" }], []]);
  await act("编辑");
  expect(of("ui.open").at(-1)).toEqual({ command: "edit", input: { id: "FAKE_TOKEN" } });
});
test("改盖住了的：空着不能存，写了新的才存", async () => {
  const { app, of, act } = await start("edit", { id: "FAKE_TOKEN" });
  expect(app.shows("text:新值（按原样保存，当前值不显示）")).toBe(true);
  expect(of("ui.set").at(-1).actions).toEqual([]);
  await app.type("id:value", "新的");
  await app.wait(50);
  await act("保存");
  expect(of("shell.setEnv")).toEqual([{ change: { set: { name: "FAKE_TOKEN", value: "新的" } } }]);
});
test("PATH：去掉一个文件夹", async () => {
  const { app, of, act } = await start("path");
  expect(app.shows("text:文件夹不存在")).toBe(true);
  await app.host.send("query", { text: "bin" });
  await app.wait(80);
  await act("移除");
  expect(of("shell.setEnv")).toEqual([{ change: { drop: "/假的/bin" } }]);
});
