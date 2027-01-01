import { expect, open, test } from "nsh/test";
import { flip, nearest } from "./Setup";
import { appOf, isLong, swapped } from "./wall";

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
  expect([flip("apscud", "a"), flip("pscud", "a"), flip("", "u")]).toEqual(["pscud", "apscud", "u"]);
});
test("复制完给小图；小图上贴住，隔多久都行，不用打开别的工具", async () => {
  const { app, of, written, options, command } = await start({ capture: DONE });
  await command("area");
  expect(written()[0]).toMatchObject({ add: DONE.file, kept: true, said: "已复制", buttons: "csapud", corner: "br", seconds: 10 });
  expect(options()[0]).toMatchObject({ mode: "area", goals: "cseptxbwu", keep: true, delay: 3, pointer: false, clear: true, after: "copy", faces: true });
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
test("交了图来就直接做，不去框；美化是带背景的编辑窗口", async () => {
  const { options, written, command } = await start({});
  await command("text", { files: ["/图/a.png"] });
  await command("redact", { files: ["/图/a.png"] });
  await command("beautify", { files: ["/图/a.png"] });
  await command("edit", { files: ["/图/a.png"] });
  expect(options().map((one: any) => [one.mode, one.dress])).toEqual([["text-file", undefined], ["redact-file", undefined], ["edit", true], ["edit", undefined]]);
  await command("pin", { files: ["/图/a.png"] });
  expect(written().at(-1)).toMatchObject({ do: "file", file: "/图/a.png" });
});
test("墙上按收藏、长图、录像挑；停在图上能直接复制", async () => {
  const one = (name: string, width: number, height: number, video = false) => ({ path: `/图/${name}`, at: Date.now(), size: 1, video, ours: true, width, height });
  const list = [one("截图 2026-12-29 10.00.01 备忘录.png", 800, 600), one("长截图 2026-12-29 10.00.02.png", 800, 1200), one("截图 2026-12-29 10.00.03.png", 400, 2000), one("录屏 2026-12-29 10.00.04.mp4", 800, 600, true)];
  expect(list.map(isLong)).toEqual([false, true, true, false]);
  expect(list.map(appOf)).toEqual(["备忘录", "", "", ""]);
  const { app, of, command } = await start({ "wall list": list, "wall copy": true });
  await command("wall");
  await app.waitFor("role:option");
  const last = (n: number) => [app.shows(`role:option >> nth=${n - 1}`), app.shows(`role:option >> nth=${n}`)];
  expect(last(4)).toEqual([true, false]);
  await app.press("role:tab[长图]");
  expect(last(2)).toEqual([true, false]);
  await app.press("role:tab[录像]");
  expect(last(1)).toEqual([true, false]);
  await app.press("role:tab[全部]");
  await app.hover("role:option >> nth=0");
  await app.press("role:button[复制]");
  await app.wait(200);
  expect(of("run").filter((one: any) => one.args[0] === "copy").map((one: any) => one.args[1])).toEqual([list[0]!.path]);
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
  expect([words.of("toast")[0].text, words.written().length]).toEqual(["已复制 12 个字符", 0]);

  const away = await start({ capture: { ...DONE, to: "l" } }, {}, ["atlas.translate/shot-file"]);
  await away.command("area");
  expect(away.options()[0].goals).toBe("cseptxbwl");
  expect(away.of("open")[0]).toEqual({ command: "atlas.translate/shot-file", input: { files: [DONE.file], text: "[1,2,3,4]" } });

  const asking = await start({ capture: { ...DONE, to: "q" } }, {}, ["atlas.chat/chat"]);
  await asking.command("area");
  expect(asking.of("open")[0]).toEqual({ command: "atlas.chat/chat", input: { files: [DONE.file] } });
});
test("下面那条：装了录屏才有录屏，点了打开它；能关掉", async () => {
  const none = await start({}, { strip: false });
  await none.command("area");
  expect(none.options()[0]).toMatchObject({ record: false, strip: false });
  const film = await start({ capture: { to: "record" } }, {}, ["atlas.record/record"]);
  await film.command("area");
  expect(film.options()[0]).toMatchObject({ record: true, strip: true });
  expect(film.of("open")[0]).toMatchObject({ command: "atlas.record/record" });
  expect(film.written()).toEqual([]);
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
  expect(written()[0]).toMatchObject({ add: DONE.file, kept: false, said: "标注未完成，点击继续", seconds: 0 });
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
test("滚完去标注：长图接着打开；接了一半退出的留小图；应用名跟着走", async () => {
  const marked = await start({ capture: { ...DONE, to: "w", file: "", app: "编的应用" }, scroll: { ...DONE, to: "a", file: "/图/长截图.png" } }, { app: true, plain: true });
  await marked.command("scroll");
  expect(JSON.parse(marked.of("run").find((one: any) => one.name === "scroll").args[0])).toMatchObject({ app: "编的应用", plain: true });
  expect(marked.options()[0]).toMatchObject({ app: true, plain: true });
  expect(marked.options()[1]).toMatchObject({ mode: "edit", file: "/图/长截图.png" });
  const half = await start({ capture: { ...DONE, to: "w", file: "" }, scroll: { ...DONE, to: "draft", kept: false, said: "长图已暂存在这里" } });
  await half.command("scroll");
  expect(half.written()[0]).toMatchObject({ kept: false, said: "长图已暂存在这里" });
});
test("拼图：先看效果，换先后再画，存的和看到的一样", async () => {
  expect([swapped(["a", "b", "c"], 0, 1), swapped(["a", "b", "c"], 2, -1), swapped(["a", "b"], 0, -1)]).toEqual([["b", "a", "c"], ["a", "c", "b"], ["a", "b"]]);
  const { app, of, command } = await start({ "wall collage": "data:image/png;base64,iVBORw0KGgo=", "wall small": [], "wall list": [], "wall collage-save": "/图/拼图.png" });
  await command("collage", { files: ["/图/a.png", "/图/b.png"] });
  const asked = (what: string) => of("run").filter((one: any) => one.name === "wall" && one.args[0] === what).map((one: any) => JSON.parse(one.input));
  expect(asked("collage").at(-1)).toMatchObject({ files: ["/图/a.png", "/图/b.png"], across: true, gap: 12, around: false });
  await app.press("role:radio[竖排]");
  await app.press("role:button[后移] >> nth=0");
  await app.wait(300);
  expect(asked("collage").at(-1)).toMatchObject({ files: ["/图/b.png", "/图/a.png"], across: false });
  await app.press("role:button[保存]");
  await app.wait(200);
  expect(asked("collage-save").at(-1)).toMatchObject({ files: ["/图/b.png", "/图/a.png"], across: false });
  await app.press("role:button[标注]");
  await app.wait(200);
  expect(of("run").filter((one: any) => one.name === "capture" && one.args[0] === "edit").map((one: any) => JSON.parse(one.args[1]).file)).toEqual(["/图/拼图.png"]);
  await app.press("role:button[移除这张图片] >> nth=0");
  await app.waitFor("请至少选择两张图片");
});
test("墙上按着 ⌘ 选几张，先点的排前面；有录像就不能拼", async () => {
  const one = (n: number, video = false) => ({ path: `/图/截图 2026-12-29 10.00.0${n}.${video ? "mp4" : "png"}`, at: Date.now() - n * 1000, size: 1, video, ours: true, width: 800, height: 600 });
  const { app, of, command } = await start({ "wall list": [one(1), one(2), one(3, true)], "wall collage": "data:image/png;base64,iVBORw0KGgo=" });
  await command("wall");
  await app.waitFor("role:option");
  await app.press("role:option >> nth=1");
  await app.keyboard.down("mod");
  await app.press("role:option >> nth=0");
  await app.press("role:option >> nth=2");
  expect(app.shows("role:button[拼成一张]")).toBe(false);
  await app.press("role:option >> nth=2");
  await app.keyboard.up("mod");
  await app.press("role:button[拼成一张]");
  await app.wait(400);
  expect(of("run").filter((one: any) => one.args[0] === "collage").map((one: any) => JSON.parse(one.input).files).at(-1)).toEqual([one(2).path, one(1).path]);
});
test("没有录屏权限先说明，点了才让系统问", async () => {
  const { app, of } = await start({ capture: { need: "screen" }, "capture access": false, "capture ask": false });
  await app.host.send("run", { command: "area", input: null });
  await app.waitFor("允许 Atlas 录制屏幕");
  expect(of("run").some((one: any) => one.args[0] === "ask")).toBe(false);
  await app.press("role:button[允许录屏]");
  await app.wait(200);
  expect(of("run").some((one: any) => one.args[0] === "ask")).toBe(true);
});
test("设置：拖小图换角，点击钮去掉", async () => {
  const { app, of } = await start({ "wall list": [] });
  await app.host.send("configure", null as never);
  await app.waitFor("role:checkbox[荧光笔]");
  await app.press("role:checkbox[荧光笔]");
  expect(of("set").at(-1)).toEqual({ id: "tools", value: "317896" });
  await app.press("role:checkbox[识别文字]");
  expect(of("set").at(-1)).toEqual({ id: "front", value: "pst" });
  await app.press("role:radio[截图后]");
  await app.waitFor("id:card");
  const { width, height } = app.layout("id:screen")!;
  await app.touch([{ id: 1, actions: [{ type: "down", target: "id:card", position: { x: 5, y: 5 } }, { type: "move", position: { x: 5 - width * 0.7, y: 5 - height * 0.7 } }, { type: "up" }] }]);
  expect(of("set").at(-1)).toEqual({ id: "corner", value: "tl" });
  await app.press("role:checkbox[标注]");
  expect(of("set").at(-1)).toEqual({ id: "buttons", value: "pscud" });
  await app.press("role:radio[文件]");
  await app.waitFor("role:button[选择文件夹…]");
  await app.press("role:button[返回截图墙]");
  await app.waitFor("还没有截图");
});
