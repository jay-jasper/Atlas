import { expect, open, test } from "nsh/test";
import { flip, nearest } from "./Setup";

const DONE = { to: "c", file: "/图/截图.png", kept: true, astray: false, frame: [1, 2, 3, 4] };
type Answers = Record<string, unknown>;
/** `answers` 按“程序 第一个参数”给回答，没写的是 null。 */
async function start(answers: Answers, settings: Record<string, unknown> = {}, have = ["atlas.upload/send"]) {
  const said: [string, any][] = [];
  const note = (name: string, answer: unknown) => async (data: unknown) => (said.push([name, data]), answer);
  let started = 0;
  const run = async (data: any) => {
    said.push(["run", data]);
    const answer = answers[`${data.name} ${data.args[0]}`] ?? answers[data.name] ?? null;
    return { code: 0, out: JSON.stringify(answer), err: "" };
  };
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.close": null, "settings.all": { corner: "br", hold: "10", buttons: "csapud", keep: true, ...settings }, "settings.set": note("set", null), "commands.hotkeyList": [],
    "activity.set": null, "activity.end": null, "ui.toast": note("toast", null), "tools.can": async ({ commands }: any) => commands.filter((c: string) => have.includes(c)), "tools.open": note("open", true), "selection.read": { files: [] }, "db.run": async (steps: unknown[]) => steps.map(() => []),
    "program.run": run, "program.start": async (data: any) => (said.push(["start", data]), ++started), "program.write": note("write", true),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1140, height: 740, host: { handlers } } as never);
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  /** 给一直开着的程序说过的话。 */
  const written = () => of("write").map((one: any) => JSON.parse(one.text));
  const options = () => of("run").filter((one: any) => one.name === "capture").map((one: any) => ({ mode: one.args[0], ...JSON.parse(one.args[1] ?? "{}") }));
  const command = async (id: string, input: unknown = null) => { await app.host.send("run", { command: id, input } as never); await app.wait(200); };
  return { app, of, written, options, command };
}

test("算：哪个角近，按钮的顺序", () => {
  expect([nearest(10, 10, 100, 60), nearest(90, 10, 100, 60), nearest(10, 50, 100, 60), nearest(90, 50, 100, 60)]).toEqual(["tl", "tr", "bl", "br"]);
  expect([flip("csapud", "a"), flip("cspud", "a"), flip("", "u")]).toEqual(["cspud", "csapud", "u"]);
});
test("复制完给小图；小图上贴住，隔多久都行，不用打开别的工具", async () => {
  const { app, of, written, options, command } = await start({ capture: DONE });
  await command("area");
  expect(written()[0]).toMatchObject({ add: DONE.file, kept: true, said: "已复制", buttons: "csapud", corner: "br", seconds: 10 });
  expect(options()[0]).toMatchObject({ mode: "area", goals: "csptxbwu", keep: true, delay: 3, pointer: false, clear: true, after: "copy", faces: true });
  await app.host.send("program.line", { id: 1, line: JSON.stringify({ act: "p", file: DONE.file, frame: DONE.frame }) } as never);
  await app.wait(200);
  expect(of("start").map((one: any) => one.name)).toEqual(["capture", "pin"]);
  expect(written()[1]).toEqual({ do: "file", file: DONE.file, at: DONE.frame, temporary: false });
  expect(of("open")).toEqual([]);
});
test("单独的命令只是把去处先定好", async () => {
  const { options, command } = await start({});
  for (const id of ["text", "redact", "scroll"]) await command(id);
  expect(options().map((one: any) => [one.mode, one.goal])).toEqual([["area", "t"], ["area", "x"], ["area", "w"]]);
  await command("redact-file", { files: ["/图/a.png"] });
  await command("text-file", { files: ["/图/a.png", "/图/b.png"] });
  expect(options().slice(3).map((one: any) => [one.mode, one.files])).toEqual([["redact-file", ["/图/a.png"]], ["text-file", ["/图/a.png", "/图/b.png"]]]);
});
test("各个去处：没留的贴完就删，滚动接着用同一块，翻译和上传才交给别的工具", async () => {
  const pinned = await start({ capture: { ...DONE, to: "p", kept: false } });
  await pinned.command("area");
  expect(pinned.written()).toEqual([{ do: "file", file: DONE.file, at: DONE.frame, temporary: true }]);

  const long = await start({ capture: { ...DONE, to: "w", file: "" }, scroll: { ...DONE, file: "/图/长截图.png", said: "长图已复制" } });
  await long.command("scroll");
  expect(JSON.parse(long.of("run").find((one: any) => one.name === "scroll").args[0])).toMatchObject({ frame: DONE.frame, keep: true });
  expect(long.written()[0]).toMatchObject({ add: "/图/长截图.png", said: "长图已复制" });

  const words = await start({ capture: { text: 12, astray: false } });
  await words.command("text");
  expect([words.of("toast")[0].text, words.written().length]).toEqual(["已复制 12 个字", 0]);

  const away = await start({ capture: { ...DONE, to: "l" } }, {}, ["atlas.translate/shot-file"]);
  await away.command("area");
  expect(away.options()[0].goals).toBe("csptxbwl");
  expect(away.of("open")[0]).toEqual({ command: "atlas.translate/shot-file", input: { files: [DONE.file], text: "[1,2,3,4]" } });

  const asking = await start({ capture: { ...DONE, to: "q" } }, {}, ["atlas.chat/chat"]);
  await asking.command("area");
  expect(asking.of("open")[0]).toEqual({ command: "atlas.chat/chat", input: { files: [DONE.file] } });
});
test("贴图：上次贴着的才在打开时开程序", async () => {
  const none = await start({ "pin count": 0 });
  await none.app.wait(200);
  expect(none.of("start")).toEqual([]);
  const some = await start({ "pin count": 2 });
  await some.app.wait(200);
  expect(some.of("start").map((one: any) => one.name)).toEqual(["pin"]);
  await some.command("pin-back");
  await some.command("pin");
  expect(some.written().map((one: any) => one.do)).toEqual(["stay", "back", "clipboard"]);
});
test("画了一半就关掉的，留一张小图能接着画；小图不收就是 0 秒", async () => {
  const { written, options, command } = await start({ capture: { ...DONE, to: "draft", kept: false } }, { hold: "0", then: "copy", tools: "31", front: "c" });
  await command("area");
  expect(options()[0]).toMatchObject({ quick: true, tools: "31", front: "c" });
  expect(written()[0]).toMatchObject({ add: DONE.file, kept: false, said: "没画完，点一下接着画", seconds: 0 });
});
test("贴图上点标注：画完再贴住就换掉原来那张；认字直接认", async () => {
  const { app, written, options, command } = await start({ capture: { ...DONE, to: "p" } });
  await command("pin");
  await app.host.send("program.line", { id: 1, line: JSON.stringify({ act: "a", id: "旧的", file: "/贴图/旧的.png" }) } as never);
  await app.wait(200);
  expect(options()[0]).toMatchObject({ mode: "edit", file: "/贴图/旧的.png" });
  expect(written().at(-1)).toEqual({ do: "file", file: DONE.file, instead: "旧的", temporary: false });
  await app.host.send("program.line", { id: 1, line: JSON.stringify({ act: "t", id: "旧的", file: "/贴图/旧的.png" }) } as never);
  await app.wait(200);
  expect(options()[1]).toMatchObject({ mode: "text-file", files: ["/贴图/旧的.png"] });
});
test("没有录屏权限先说明，点了才让系统问", async () => {
  const { app, of } = await start({ capture: { need: "screen" }, "capture access": false, "capture ask": false });
  await app.host.send("run", { command: "area", input: null });
  await app.waitFor("先让 Atlas 看见屏幕");
  expect(of("run").some((one: any) => one.args[0] === "ask")).toBe(false);
  await app.press("role:button[允许录屏]");
  await app.wait(200);
  expect(of("run").some((one: any) => one.args[0] === "ask")).toBe(true);
});
test("设置：拖小图换角，点按钮去掉", async () => {
  const { app, of } = await start({ "wall list": [] });
  await app.host.send("configure", null as never);
  await app.waitFor("id:card");
  const { width, height } = app.layout("id:screen")!;
  await app.touch([{ id: 1, actions: [{ type: "down", target: "id:card", position: { x: 5, y: 5 } }, { type: "move", position: { x: 5 - width * 0.7, y: 5 - height * 0.7 } }, { type: "up" }] }]);
  expect(of("set").at(-1)).toEqual({ id: "corner", value: "tl" });
  await app.press("role:checkbox[标注]");
  expect(of("set").at(-1)).toEqual({ id: "buttons", value: "cspud" });
  await app.press("role:checkbox[荧光笔]");
  expect(of("set").at(-1)).toEqual({ id: "tools", value: "317896" });
  await app.press("role:checkbox[认字]");
  expect(of("set").at(-1)).toEqual({ id: "front", value: "cspt" });
});
