import { expect, open, test } from "nsh/test";
import { flip, nearest } from "./Setup";

const DONE = { to: "c", file: "/图/截图.png", kept: true, astray: false, frame: [1, 2, 3, 4] };
async function start(done: unknown, settings: Record<string, unknown> = {}, have = ["atlas.pin/file"]) {
  const said: [string, any][] = [];
  const note = (name: string, answer: unknown) => async (data: unknown) => (said.push([name, data]), answer);
  const run = async (data: any) => (said.push(["run", data]), { code: 0, out: JSON.stringify(data.args[0] === "access" || data.args[0] === "ask" ? false : done), err: "" });
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.close": null, "settings.all": { corner: "br", hold: "10", buttons: "csapud", keep: true, ...settings }, "settings.set": note("set", null), "commands.hotkeyList": [],
    "activity.set": null, "ui.toast": note("toast", null), "tools.can": async ({ commands }: any) => commands.filter((c: string) => have.includes(c)), "tools.open": note("open", true),
    "program.run": run, "program.start": note("start", 1), "program.write": note("write", true),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1060, height: 700, host: { handlers } } as never);
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  return { app, of };
}

test("算：哪个角近，按钮的顺序", () => {
  expect([nearest(10, 10, 100, 60), nearest(90, 10, 100, 60), nearest(10, 50, 100, 60), nearest(90, 50, 100, 60)]).toEqual(["tl", "tr", "bl", "br"]);
  expect([flip("csapud", "a"), flip("cspud", "a"), flip("", "u")]).toEqual(["cspud", "csapud", "u"]);
});
test("复制完给卡片，没装上传就没有 U；去打码的只交出去，不出卡片", async () => {
  const one = await start(DONE);
  await one.app.host.send("run", { command: "area", input: null });
  await one.app.wait(200);
  expect(JSON.parse(one.of("write")[0].text)).toMatchObject({ add: DONE.file, kept: true, said: "已复制", buttons: "csapd", corner: "br", seconds: 10 });
  expect(JSON.parse(one.of("run")[0].args[1])).toMatchObject({ goals: "csp", keep: true, delay: 3, pointer: false, clear: true });
  // 卡片上按了贴住
  await one.app.host.send("program.line", { id: 1, line: JSON.stringify({ act: "p", file: DONE.file, frame: DONE.frame }) });
  await one.app.wait(200);
  expect(one.of("open")[0]).toEqual({ command: "atlas.pin/file", input: { files: [DONE.file], text: "[1,2,3,4]" } });

  const two = await start({ ...DONE, to: "x", kept: false }, {}, ["atlas.redact/file"]);
  await two.app.host.send("run", { command: "area", input: null });
  await two.app.wait(200);
  expect([two.of("open")[0].command, two.of("write").length]).toEqual(["atlas.redact/file", 0]);
});
test("没有录屏权限先说明，点了才让系统问", async () => {
  const { app, of } = await start({ need: "screen" });
  await app.host.send("run", { command: "area", input: null });
  await app.waitFor("先让 Atlas 看见屏幕");
  expect(of("run").some((one: any) => one.args[0] === "ask")).toBe(false);
  await app.press("role:button[允许录屏]");
  await app.wait(200);
  expect(of("run").some((one: any) => one.args[0] === "ask")).toBe(true);
});
test("设置：拖小图换角，点按钮去掉", async () => {
  const { app, of } = await start(null);
  await app.host.send("configure", null as never);
  await app.waitFor("id:card");
  const { width, height } = app.layout("id:screen")!;
  await app.touch([{ id: 1, actions: [{ type: "down", target: "id:card", position: { x: 5, y: 5 } }, { type: "move", position: { x: 5 - width * 0.7, y: 5 - height * 0.7 } }, { type: "up" }] }]);
  expect(of("set").at(-1)).toEqual({ id: "corner", value: "tl" });
  await app.press("role:checkbox[标注]");
  expect(of("set").at(-1)).toEqual({ id: "buttons", value: "cspud" });
});
