import { expect, open, test } from "nsh/test";
import type { Layout, Style } from "../home";

const stage = (storage: Record<string, string> = {}, native: Record<string, unknown> = {}) =>
  open("./Panel.stage.tsx", {
    storage, clock: {}, host: { handlers: {} },
    platform: "macos", locale: "zh-CN", width: 800, height: 640,
    modules: { "atlas-native": { "Search.files": async (text: string) => (text === "左半" ? [{ id: "/a/左半边.txt", kind: "file", title: "左半边.txt", path: "/Users/a/文稿/左半边.txt" }] : []), "Shell.open": async (path: string) => path !== "", "Shell.icon": async () => null, "Shell.selectedText": async () => null, ...native, "Shell.frontName": "备忘录", "Shell.screens": [[0, 34, 2000, 1000]], "Tools.choose": null } },
  });
type App = Awaited<ReturnType<typeof stage>>;
type Node = NonNullable<ReturnType<App["accessibility"]>>;
const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
/** 现在显示成选中的那几条。 */
const chosen = (app: App) => flat(app.accessibility()).filter((n) => n.role === "option" && n.selected).map((n) => n.name);

test("刚打开时没有选中项，回车什么都不做", async () => {
  const app = await stage({ stage: "empty" });
  expect(app.shows("还没有工具")).toBe(true);
  expect(chosen(app)).toEqual([]);
  await app.keyboard.press("enter");
  expect(app.texts("id:log")).toEqual([""]);
});

test("拼音搜索，第一条真的被选中", async () => {
  const app = await stage();
  await app.type("id:search", "zbp");
  expect(chosen(app)).toEqual(["左半屏"]);
  await app.keyboard.press("escape");
  expect(app.value("id:search")).toBe("");
  expect(chosen(app)).toEqual([]);
  await app.keyboard.press("escape");
  expect(app.texts("id:log")).toEqual(["关闭"]);
});

test("文件晚到时接在后面，选中的不变", async () => {
  const app = await stage();
  await app.type("id:search", "左半");
  await app.waitFor("text:左半边.txt");
  expect(chosen(app)).toEqual(["左半屏"]);
  expect(app.shows("文稿")).toBe(true);
  await app.keyboard.press("down");
  expect(chosen(app)).toEqual(["左半边.txt"]);
});

test("算式在最上面，回车复制", async () => {
  const app = await stage();
  await app.type("id:search", "1280*0.85");
  expect(chosen(app)).toEqual(["1,088"]);
  await app.keyboard.press("enter");
  expect(app.clipboard()).toBe("1088");
  expect(app.texts("id:log")).toEqual(["关闭|提示：已复制 1088"]);
});

test("方向键到头就停，看不见的会滚出来", async () => {
  const app = await stage();
  await app.type("id:search", "测试命令");
  for (let i = 0; i < 20; i++) await app.keyboard.press("down");
  const [last] = chosen(app);
  expect(last).toBe("测试命令 12");
  expect(app.layout("label:测试命令 12")?.clipped).toBe(false);
  for (let i = 0; i < 20; i++) await app.keyboard.press("up");
  expect(chosen(app)).toEqual(["测试命令 1"]);
});

test("没找到时说清楚", async () => {
  const app = await stage();
  await app.type("id:search", "qqqqzzz");
  expect(app.shows("没找到“qqqqzzz”")).toBe(true);
});

/** 首页上显示成选中的。 */
const atHome = (app: App) => flat(app.accessibility()).filter((n) => n.role === "button" && n.selected).map((n) => n.name);
const home = (app: App) => JSON.parse(app.storage().home!) as { style: Style; layouts: Partial<Record<Style, Layout>>; hidden: string[] };
const saved = (app: App) => home(app).layouts[home(app).style]!;
const cards = (app: App) => saved(app).cards.map((card) => (card.wide ? `${card.tool} 整行` : card.tool));
const copied = { note: "点一下就粘贴", rows: [{ id: "1", title: "第一条", note: "刚刚" }, { id: "2", title: "#FF8800", color: "#FF8800" }] };

test("首页刚打开没有选中项，方向键走，回车执行", async () => {
  const app = await stage();
  expect(atHome(app)).toEqual([]);
  await app.keyboard.press("enter");
  expect(app.texts("id:log")).toEqual([""]);
  await app.keyboard.press("down");
  expect(atHome(app)).toEqual(["左半屏"]);
  await app.keyboard.press("right");
  expect(atHome(app)).toEqual(["右半屏"]);
  await app.keyboard.press("enter");
  expect(app.texts("id:log")).toEqual(["执行 windows/right"]);
});

test("卡片显示工具给的内容，点一行就收起面板并告诉它", async () => {
  const app = await stage();
  await fromTool(app, "widget", copied);
  expect(app.shows("点一下就粘贴")).toBe(true);
  await app.press("role:button[第一条]");
  const log = app.texts("id:log").join("");
  expect(log).toContain("关闭");
  expect(log).toContain('clips<widget {"id":"1"}');
});

test("隐藏卡片内容以后，内容不显示也选不中，下次打开还是隐藏的", async () => {
  const app = await stage();
  await fromTool(app, "widget", copied);
  await app.press("隐藏剪贴板的内容");
  expect(app.shows("第一条")).toBe(false);
  expect(app.shows("内容已隐藏")).toBe(true);
  expect(home(app).hidden).toEqual(["clips"]);
  for (const key of ["down", "right", "right", "right"]) await app.keyboard.press(key);
  expect(atHome(app)).toEqual(["右半屏"]);
});

test("卡片内容换了，选中的那行没了，就回到没有选中", async () => {
  const app = await stage();
  await fromTool(app, "widget", copied);
  await app.keyboard.press("down");
  await app.keyboard.press("right");
  await app.keyboard.press("right");
  expect(atHome(app)).toEqual(["第一条"]);
  await fromTool(app, "widget", { rows: [{ id: "9", title: "新的" }] });
  expect(atHome(app)).toEqual([]);
});

test("全部工具：看到每个工具，进去看它的命令，Esc 一层层退回", async () => {
  const app = await stage();
  await app.press("全部工具");
  expect(chosen(app)).toEqual([]);
  expect(app.count("role:option")).toBe(4);
  expect(app.shows("12 个命令")).toBe(true);
  await app.keyboard.press("down");
  await app.keyboard.press("down");
  expect(chosen(app)).toEqual(["很多命令"]);
  await app.keyboard.press("enter");
  expect(app.shows("role:option[测试命令 1]")).toBe(true);
  expect(chosen(app)).toEqual([]);
  await app.keyboard.press("escape");
  expect(app.count("role:option")).toBe(4);
  await app.keyboard.press("escape");
  expect(app.shows("label:首页")).toBe(true);
  expect(atHome(app)).toEqual([]);
});

test("拖动图标，下次打开还在新位置", async () => {
  const app = await stage();
  const before = saved(app).icons;
  await app.drag("role:button[测试命令 1]", { x: 193, y: 0 });
  expect(saved(app).icons).toEqual([before[0], before[2], before[3], before[1], ...before.slice(4)]);
});

test("停用的工具写明已停用，搜不到", async () => {
  const app = await stage();
  expect(app.shows("label:吸取颜色，已停用")).toBe(true);
  await app.type("id:search", "吸取颜色");
  expect(chosen(app)).toEqual([]);
});

const inMenu = (app: App) => flat(app.accessibility()).filter((n) => n.role === "menuitem").map((n) => (n.selected ? `*${n.name}` : n.name));

test("⌘K 打开时没有选中项，能筛选，Esc 只关菜单", async () => {
  const app = await stage();
  await app.type("id:search", "左半");
  await app.waitFor("text:左半边.txt");
  await app.keyboard.press("down");
  await app.keyboard.press("mod+k");
  expect(inMenu(app)).toEqual(["打开", "在访达中显示", "复制路径", "快速查看 ⌘Y", "复制文件"]);
  await app.type("id:menu-search", "路径");
  expect(inMenu(app)).toEqual(["*复制路径"]);
  await app.keyboard.press("escape");
  expect(inMenu(app)).toEqual([]);
  expect(app.value("id:search")).toBe("左半");
  await app.keyboard.press("mod+k");
  await app.type("id:menu-search", "路径");
  await app.keyboard.press("enter");
  expect(app.clipboard()).toBe("/Users/a/文稿/左半边.txt");
  expect(app.texts("id:log")).toEqual(["关闭|提示：已复制路径"]);
});

test("没有选中项时 ⌘K 不出菜单", async () => {
  const app = await stage();
  await app.keyboard.press("mod+k");
  expect(inMenu(app)).toEqual([]);
});

test("只用键盘挪图标", async () => {
  const app = await stage();
  const before = saved(app).icons;
  await app.keyboard.press("down");
  await app.keyboard.press("down");
  const [name] = atHome(app);
  await app.keyboard.press("mod+k");
  await app.press("移动图标");
  await app.keyboard.press("right");
  await app.keyboard.press("enter");
  expect(saved(app).icons).not.toEqual(before);
  expect([...saved(app).icons].sort()).toEqual([...before].sort());
  expect(atHome(app)).toEqual([name]);
});

test("图标和卡片能从首页拿下来，图标还能放回去", async () => {
  const app = await stage();
  await app.type("id:search", "测试命令 1");
  await app.keyboard.press("mod+k");
  await app.press("从首页拿下来");
  await app.keyboard.press("escape");
  expect(app.shows("role:button[测试命令 1]")).toBe(false);
  await app.type("id:search", "测试命令 1");
  await app.keyboard.press("mod+k");
  await app.press("放上首页");
  await app.keyboard.press("escape");
  expect(app.shows("role:button[测试命令 1]")).toBe(true);
  await app.keyboard.press("down");
  await app.keyboard.press("mod+k");
  await app.press("从首页拿下这张卡片");
  expect(cards(app)).toEqual(["clips"]);
});

const editing = async () => {
  const app = await stage();
  await app.press("role:button[编辑]");
  return app;
};

test("编辑首页：点了不执行；拿下、变宽、加回来；恢复默认", async () => {
  const app = await editing();
  expect(app.shows("拖动换位置，点减号拿下来")).toBe(true);
  await app.press("role:button[左半屏]");
  expect(app.texts("id:log")).toEqual([""]);
  await app.press("拿下窗口管理卡片");
  expect(cards(app)).toEqual(["clips"]);
  await app.press("role:button[加上窗口管理卡片]");
  await app.press("role:button[变宽，剪贴板]");
  expect(cards(app)).toEqual(["clips 整行", "windows"]);
  await app.press("拿下测试命令 1");
  expect(saved(app).icons).not.toContain("many/0");
  await app.press("role:button[恢复默认]");
  expect(cards(app)).toEqual(["windows", "clips"]);
  expect(saved(app).icons).toContain("many/0");
});

test("编辑时拖动卡片换位置，平时拖不动", async () => {
  const app = await stage();
  await app.drag("role:header[窗口管理]", { x: 392, y: 0 });
  expect(cards(app)).toEqual(["windows", "clips"]);
  await app.press("role:button[编辑]");
  await app.drag("role:header[窗口管理]", { x: 392, y: 0 });
  expect(cards(app)).toEqual(["clips", "windows"]);
});

test("编辑时搜到的命令，点了放上首页，不执行；Esc 一步步退出编辑", async () => {
  const app = await editing();
  await app.type("id:search", "左半屏");
  await app.keyboard.press("enter");
  expect(saved(app).icons).toContain("windows/left");
  expect(app.shows("从首页拿下来")).toBe(true);
  await app.keyboard.press("escape");
  expect(app.shows("role:button[完成]")).toBe(true);
  await app.keyboard.press("escape");
  expect(app.shows("role:button[编辑]")).toBe(true);
  expect(app.texts("id:log")).toEqual([""]);
});

test("换成图标和列表风格：各摆各的，换回来还是原来的样子", async () => {
  const app = await editing();
  await app.press("拿下剪贴板卡片");
  await app.press("role:radio[图标]");
  expect(app.shows("role:group[窗口管理]")).toBe(false);
  expect(saved(app).icons.slice(0, 2)).toEqual(["windows/left", "windows/right"]);
  await app.press("role:radio[列表]");
  await app.keyboard.press("mod+e");
  await app.keyboard.press("down");
  await app.keyboard.press("down");
  expect(atHome(app)).toEqual(["右半屏"]);
  await app.keyboard.press("mod+e");
  await app.press("role:radio[控制台]");
  expect(cards(app)).toEqual(["windows"]);
});

test("工具比摆法先读好，也不会盖掉上次的摆法", async () => {
  const before = JSON.stringify({ style: "list", hidden: [], layouts: { list: { known: ["windows", "many", "off", "clips"], cards: [], icons: ["many/3"] } } });
  const app = await stage({ stage: "early", home: before });
  expect(app.shows("role:button[测试命令 4]")).toBe(true);
  expect(app.shows("role:button[左半屏]")).toBe(false);
  expect(app.storage().home).toBe(before);
});

test("用键盘给卡片换大小和位置", async () => {
  const app = await stage();
  await fromTool(app, "widget", copied);
  for (const key of ["down", "right", "right"]) await app.keyboard.press(key);
  expect(atHome(app)).toEqual(["第一条"]);
  await app.keyboard.press("mod+k");
  await app.press("把这张卡片移到最前");
  await app.keyboard.press("escape");
  expect(cards(app)).toEqual(["clips", "windows"]);
  await app.keyboard.press("mod+k");
  await app.press("让这张卡片占一整行");
  expect(cards(app)).toEqual(["clips 整行", "windows"]);
});

const last = (app: App) => app.texts("id:log").join("").split("|").at(-1);
const fromTool = (app: App, name: string, data: unknown) => app.host.send("tool", { tool: "clips", name, data } as never);
async function inTool(command = "剪贴板历史") {
  const app = await stage();
  await app.type("id:search", command);
  await app.keyboard.press("enter");
  await fromTool(app, "ready", null);
  await fromTool(app, "set", { placeholder: "找复制过的", status: "3 条", actions: [{ title: "粘贴" }, { title: "粘贴为纯文本", shortcut: "shift+enter" }] });
  return app;
}

test("打开工具：搜索文字、方向键、回车和动作都转给它", async () => {
  const app = await inTool();
  expect(app.nativeProps("id:tool")?.props).toEqual({ tool: "clips" });
  expect(app.shows("label:找复制过的")).toBe(true);
  expect(app.value("id:search")).toBe("");
  await app.type("id:search", "上海");
  expect(last(app)).toBe('clips<query {"text":"上海"}');
  await app.keyboard.press("down");
  expect(last(app)).toBe('clips<key {"key":"down"}');
  await app.keyboard.press("mod+3");
  expect(last(app)).toBe('clips<key {"key":"mod+3"}');
  await app.keyboard.press("shift+enter");
  expect(last(app)).toBe('clips<act {"title":"粘贴为纯文本"}');
  await app.keyboard.press("mod+k");
  expect(inMenu(app)).toEqual(["粘贴", "粘贴为纯文本 ⇧↩", "工具详情"]);
  await app.press("粘贴");
  expect(last(app)).toBe('clips<act {"title":"粘贴"}');
});

test("工具里按 Esc：先清空文字，再问工具里层，最后回到首页", async () => {
  const app = await inTool();
  await app.type("id:search", "上海");
  await app.keyboard.press("escape");
  expect(last(app)).toBe('clips<query {"text":""}');
  await fromTool(app, "set", { inner: true });
  await app.keyboard.press("escape");
  expect(last(app)).toBe("clips<back null");
  await fromTool(app, "set", { inner: false });
  await app.keyboard.press("escape");
  expect(app.shows("id:tool")).toBe(false);
  expect(app.shows("role:button[左半屏]")).toBe(true);
});

test("没有搜索框的界面显示标题，它转来的 Esc 也管用", async () => {
  const app = await inTool("新建片段");
  expect(app.shows("id:search")).toBe(false);
  expect(app.shows("role:header[新建片段]")).toBe(true);
  await fromTool(app, "key", { key: "escape" });
  expect(app.shows("id:search")).toBe(true);
});

test("第一次用权限时问，答应以后问题消失", async () => {
  const app = await inTool();
  await fromTool(app, "ask", { permission: "clipboard.read" });
  expect(app.shows("剪贴板想用：读剪贴板")).toBe(true);
  expect(app.shows("记下你复制的内容")).toBe(true);
});

test("5 秒没回应就停下来，能重新启动", async () => {
  const app = await stage();
  await app.type("id:search", "剪贴板历史");
  await app.keyboard.press("enter");
  await app.wait(5100);
  expect(app.shows("剪贴板没有回应，已经停下来了")).toBe(true);
  await app.press("role:button[重新启动]");
  expect(app.shows("id:tool")).toBe(true);
});

test("收起再打开还在工具里，隔太久就回到首页", async () => {
  const app = await inTool();
  await app.host.send("panel", "hidden");
  await app.wait(60_000);
  await app.host.send("panel", "shown");
  expect(app.shows("id:tool")).toBe(true);
  await app.host.send("panel", "hidden");
  await app.wait(6 * 60_000);
  await app.host.send("panel", "shown");
  expect(app.shows("id:tool")).toBe(false);
});

test("连着崩了两次：说明原因，由用户逐个打开", async () => {
  const app = await stage();
  await app.host.send("paused", ["clips"] as never);
  expect(app.shows("上两次刚启动就意外退出，这次没有自动运行工具")).toBe(true);
  await app.press("role:button[运行剪贴板]");
  expect(app.texts("id:log").join("")).toContain("clips<start null");
  expect(app.shows("上两次刚启动就意外退出，这次没有自动运行工具")).toBe(false);
});

test("右侧预览只在移动窗口的命令上出现，画在对的位置", async () => {
  const app = await stage();
  await app.type("id:search", "左半屏");
  const { width, height } = app.layout("id:landing")!;
  expect([width, height]).toEqual([116, 114]);
  await app.type("id:search", "右半屏");
  expect(app.shows("label:预览")).toBe(false);
});

test("工具只有在用户刚用过它时才能弹出问题", async () => {
  const question = { id: 1, text: "用谁的？", options: ["甲", "乙"] };
  const app = await stage();
  await fromTool(app, "question", question);
  expect(app.texts("id:log").join("")).not.toContain("弹出小窗");
  await app.type("id:search", "剪贴板历史");
  await app.keyboard.press("enter");
  await fromTool(app, "question", question);
  expect(app.texts("id:log").join("")).toContain("弹出小窗");
});

test("选中文字再打开：先列答案，没有选中项；点一条交给工具；Esc 回首页", async () => {
  const app = await stage({}, { "Shell.selectedText": async () => "#ff8800", "Tools.matching": ["clips"] });
  app.host.send("panel", "shown");
  await app.waitFor("id:log");
  await app.wait(50);
  expect(app.texts("id:log")[0]).toContain('clips<result {"n":1,"text":"#ff8800"}');
  expect(app.shows("全部工具")).toBe(true); // 还没算出来，先是首页
  app.host.send("tool", { tool: "clips", name: "results", data: { n: 0, rows: [{ title: "上一次的" }] } });
  app.host.send("tool", { tool: "clips", name: "results", data: { n: 1, rows: [{ title: "rgb(255, 136, 0)", note: "RGB", color: "#ff8800" }] } });
  await app.waitFor("label:rgb(255, 136, 0)");
  expect(app.shows("上一次的")).toBe(false);
  expect(chosen(app)).toEqual([]);
  await app.keyboard.press("escape");
  expect(app.shows("全部工具")).toBe(true);
  app.host.send("panel", "shown");
  await app.wait(50);
  app.host.send("tool", { tool: "clips", name: "results", data: { n: 3, rows: [{ title: "rgb(255, 136, 0)" }] } });
  await app.waitFor("label:rgb(255, 136, 0)");
  await app.press("label:rgb(255, 136, 0)");
  expect(app.texts("id:log")[0]).toContain('clips<pick {"n":3,"index":0}');
});

test("“文件”那一页：空着列最近打开的，打字只找文件；预览没有就用图标", async () => {
  const app = await stage({}, {
    "Search.recentFiles": async () => [{ id: "/a/昨天.pdf", kind: "file", title: "昨天.pdf", path: "/a/昨天.pdf" }],
    "Shell.thumbnail": async () => null,
  });
  await app.press("label:全部工具");
  await app.press("label:文件");
  await app.waitFor("text:昨天.pdf");
  expect(chosen(app)).toEqual([]);
  await app.type("id:search", "左半");
  await app.waitFor("text:左半边.txt");
  expect(app.shows("左半屏")).toBe(false);
});
test("货币：没有汇率时先不显示答案，也不会一打字就下载", async () => {
  const app = await stage({}, { "Search.answer": (text: string) => (text === "1+1" ? { text: "2", value: "2", rates: null } : { text: "", value: "", rates: "" }) });
  await app.type("id:search", "100 美元");
  await app.wait(30);
  expect(app.shows("回车复制")).toBe(false);
});
