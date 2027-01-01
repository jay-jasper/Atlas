import { expect, open, test } from "nsh/test";
import type { Layout, Style } from "../home";

const stage = (storage: Record<string, string> = {}, native: Record<string, unknown> = {}, platform: "macos" | "linux" = "macos") =>
  open("./Panel.stage.tsx", {
    storage: { launcher: '{"plain":false}', ...storage }, clock: {}, host: { handlers: {} },
    platform, locale: "zh-CN", width: 800, height: 640,
    modules: { "atlas-native": { "Search.files": async (text: string) => (text === "左半" ? [{ id: "/a/左半边.txt", kind: "file", title: "左半边.txt", path: "/Users/a/文稿/左半边.txt" }] : []), "Shell.open": async (path: string) => path !== "", "Shell.icon": async () => null, "Shell.selectedText": async () => null, "Shell.selectedFiles": async () => [], ...native, "Shell.frontName": "备忘录", "Shell.screens": [[0, 34, 2000, 1000]], "Tools.choose": null } },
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

test("⌘W 一次就关掉面板，不先清空文字", async () => {
  const app = await stage();
  await app.type("id:search", "zbp");
  await app.keyboard.press("mod+w");
  expect(app.texts("id:log")).toEqual(["关闭"]);
});

test("打同样的字，上次选的那条排到第一；重开还记得", async () => {
  const app = await stage();
  await app.type("id:search", "测试命令");
  expect(chosen(app)).toEqual(["测试命令 1"]);
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  const again = await stage(app.storage() as Record<string, string>);
  await again.type("id:search", "测试命令");
  expect(chosen(again)).toEqual(["测试命令 2"]);
});

test("名字对不上、靠关键词找到的，写明是哪个词", async () => {
  const app = await stage();
  await app.type("id:search", "right");
  expect(chosen(app)).toEqual(["右半屏"]);
  expect(app.shows("Right Half")).toBe(true);
  await app.type("id:search", "ybp");
  expect(app.shows("Right Half")).toBe(false);
});

test("文件晚到时接在后面，选中的不变", async () => {
  const app = await stage();
  await app.type("id:search", "左半");
  await app.waitFor("text:左半边.txt");
  expect(chosen(app)).toEqual(["左半屏"]);
  expect(app.shows("~/文稿")).toBe(true);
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
  for (let i = 0; i < 11; i++) await app.keyboard.press("down");
  expect(chosen(app)).toEqual(["测试命令 12"]);
  expect(app.layout("label:测试命令 12")?.clipped).toBe(false);
  for (let i = 0; i < 20; i++) await app.keyboard.press("down");
  expect(chosen(app)).toEqual(["在应用市场中搜索"]); // 去处接在后面，组名的高度也算进去了
  expect(app.layout("role:option[在应用市场中搜索]")?.clipped).toBe(false);
  for (let i = 0; i < 20; i++) await app.keyboard.press("up");
  expect(chosen(app)).toEqual(["测试命令 1"]);
});

test("选中要填东西的命令，右边出现格子，Tab 过去填，回车带着填的运行", async () => {
  const app = await stage({ stage: "fill" });
  await app.type("id:search", "左半屏");
  expect(app.layout("id:argument-place") ?? null).toBe(null);
  await app.keyboard.press("escape");
  await app.type("id:search", "查路线");
  await app.keyboard.press("enter"); // 没填也能运行
  await app.keyboard.press("tab");
  await app.type("id:argument-place", "机场");
  expect(app.value("id:search")).toBe("查路线");
  await app.keyboard.press("enter");
  expect(app.texts("id:log")).toEqual(['执行 maps/go|执行 maps/go {"args":{"place":"机场"}}']);
});

test("在格子里按 Esc 回到搜索框，换一条命令就清空", async () => {
  const app = await stage({ stage: "fill" });
  await app.type("id:search", "地图");
  await app.keyboard.press("tab");
  await app.keyboard.press("a"); // 字进了哪里，光标就在哪里
  expect(app.value("id:argument-place")).toBe("a");
  await app.keyboard.press("escape");
  expect([app.value("id:search"), app.value("id:argument-place")]).toEqual(["地图", "a"]);
  await app.keyboard.press("tab");
  await app.keyboard.press("down");
  expect([app.value("id:search"), app.value("id:argument-place")]).toEqual(["地图", ""]);
  await app.keyboard.press("escape"); // 光标回到搜索框了，所以清掉的是搜索的字
  expect(app.value("id:search")).toBe("");
});

test("没找到时说清楚", async () => {
  const app = await stage();
  await app.type("id:search", "qqqqzzz");
  expect(app.shows("没有找到“qqqqzzz”，可以继续：")).toBe(true);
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
  expect(app.shows("没有找到“吸取颜色”，可以继续：")).toBe(true);
});

const inMenu = (app: App) => flat(app.accessibility()).filter((n) => n.role === "menuitem").map((n) => (n.selected ? `*${n.name}` : n.name));

test("⌘K 打开时没有选中项，能筛选，Esc 只关菜单", async () => {
  const app = await stage();
  await app.type("id:search", "左半");
  await app.waitFor("text:左半边.txt");
  await app.keyboard.press("down");
  await app.keyboard.press("mod+k");
  expect(inMenu(app)).toEqual(["打开", "在访达中显示 ⌘↩", "打开方式… ⌘O", "快速查看 ⌘Y", "选取并继续选择 ⇧↓", "复制文件 ⇧⌘C", "复制路径 ⌥⌘C", "设置快捷键", "设置别名…", "添加到首页", "置顶 ⇧⌘P", "以后不再显示", "移到废纸篓"]);
  await app.type("id:menu-search", "路径");
  expect(inMenu(app)).toEqual(["*复制路径 ⌥⌘C"]);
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
  await app.press("从首页移除");
  await app.keyboard.press("escape");
  expect(app.shows("role:button[测试命令 1]")).toBe(false);
  await app.type("id:search", "测试命令 1");
  await app.keyboard.press("mod+k");
  await app.press("添加到首页");
  await app.keyboard.press("escape");
  expect(app.shows("role:button[测试命令 1]")).toBe(true);
  await app.keyboard.press("down");
  await app.keyboard.press("mod+k");
  await app.press("从首页移除");
  expect(cards(app)).toEqual(["clips"]);
});

const editing = async () => {
  const app = await stage();
  await app.press("role:button[编辑]");
  return app;
};

test("编辑首页：点了不执行；拿下、变宽、加回来；恢复默认", async () => {
  const app = await editing();
  expect(app.shows("拖动以移动，点减号移除")).toBe(true);
  await app.press("role:button[左半屏]");
  expect(app.texts("id:log")).toEqual([""]);
  await app.press("移除窗口管理卡片");
  expect(cards(app)).toEqual(["clips"]);
  await app.press("role:button[添加窗口管理卡片]");
  await app.press("role:button[变宽，剪贴板]");
  expect(cards(app)).toEqual(["clips 整行", "windows"]);
  await app.press("移除测试命令 1");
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
  expect(app.shows("从首页移除")).toBe(true);
  await app.keyboard.press("escape");
  expect(app.shows("role:button[完成]")).toBe(true);
  await app.keyboard.press("escape");
  expect(app.shows("role:button[编辑]")).toBe(true);
  expect(app.texts("id:log")).toEqual([""]);
});

test("换成图标和列表风格：各摆各的，换回来还是原来的样子", async () => {
  const app = await editing();
  await app.press("移除剪贴板卡片");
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
  await app.press("移到最前");
  await app.keyboard.press("escape");
  expect(cards(app)).toEqual(["clips", "windows"]);
  await app.keyboard.press("mod+k");
  await app.press("占满一行");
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
  expect(app.shows("“剪贴板”想读取剪贴板")).toBe(true);
  expect(app.shows("记下你复制的内容")).toBe(true);
});

test("5 秒没回应就停下来，能重新启动", async () => {
  const app = await stage();
  await app.type("id:search", "剪贴板历史");
  await app.keyboard.press("enter");
  await app.wait(5100);
  expect(app.shows("剪贴板没有响应，已停止运行")).toBe(true);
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
  expect(app.shows("Atlas 前两次启动后不久便意外退出，因此这次没有自动运行工具")).toBe(true);
  await app.press("role:button[运行剪贴板]");
  expect(app.texts("id:log").join("")).toContain("clips<start null");
  expect(app.shows("Atlas 前两次启动后不久便意外退出，因此这次没有自动运行工具")).toBe(false);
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
  await app.host.send("panel", "shown");
  await app.waitFor("id:log");
  await app.wait(50);
  expect(app.texts("id:log")[0]).toContain('clips<result {"n":1,"text":"#ff8800"}');
  expect(app.shows("全部工具")).toBe(true); // 还没算出来，先是首页
  await app.host.send("tool", { tool: "clips", name: "results", data: { n: 0, rows: [{ title: "上一次的" }] } });
  await app.host.send("tool", { tool: "clips", name: "results", data: { n: 1, rows: [{ title: "rgb(255, 136, 0)", note: "RGB", color: "#ff8800" }] } });
  await app.waitFor("label:rgb(255, 136, 0)");
  expect(app.shows("上一次的")).toBe(false);
  expect(chosen(app)).toEqual([]);
  await app.keyboard.press("escape");
  expect(app.shows("全部工具")).toBe(true);
  await app.host.send("panel", "shown");
  await app.wait(50);
  await app.host.send("tool", { tool: "clips", name: "results", data: { n: 3, rows: [{ title: "rgb(255, 136, 0)" }] } });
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
  expect(app.shows("按回车复制")).toBe(false);
});

test("默认只有搜索框：没有首页也没有底栏；打字照样搜；按 ↓ 展开，这时没有选中项", async () => {
  const app = await stage({ launcher: "{}" });
  expect(app.shows("左半屏")).toBe(false);
  expect(app.shows("role:button[编辑]")).toBe(false);
  expect([app.layout("id:panel")?.width, app.layout("id:bar")?.height]).toEqual([640, 52]);
  await app.keyboard.press("right");
  await app.keyboard.press("enter");
  expect(app.texts("id:log")).toEqual([""]);
  await app.type("id:search", "zbp");
  expect(chosen(app)).toEqual(["左半屏"]);
  expect(app.layout("id:panel")?.width).toBe(640); // 打字时不变宽
  await app.keyboard.press("escape");
  await app.keyboard.press("down");
  expect(app.layout("id:panel")?.width).toBe(800);
  expect(app.shows("左半屏")).toBe(true);
  expect(atHome(app)).toEqual([]);
  await app.keyboard.press("down");
  expect(atHome(app)).toEqual(["左半屏"]);
  await app.host.send("panel", "hidden");
  await app.host.send("panel", "shown");
  expect(app.shows("左半屏")).toBe(false);
});

test("搜索框的高度和长度照设置的来，坏的值用默认的", async () => {
  expect((await stage({ launcher: '{"plain":true,"height":72}' })).layout("id:bar")?.height).toBe(72);
  expect((await stage({ launcher: '{"height":9000}' })).layout("id:bar")?.height).toBe(88);
  expect((await stage({ launcher: '{"height":"高"}' })).layout("id:bar")?.height).toBe(52);
  expect((await stage({ launcher: '{"width":720}' })).layout("id:panel")?.width).toBe(720);
  expect((await stage({ launcher: '{"plain":false,"width":600}' })).layout("id:panel")?.width).toBe(800); // 有首页的总是全宽
});

test("没搜到时列几个去处；“找文件”带着字过去；命令带着字运行", async () => {
  const app = await stage({ stage: "takes", prefs: JSON.stringify({ elsewhere: ["reader/go", "files"], engine: "google" }) });
  await app.type("id:search", "没有这个东西");
  expect(chosen(app)).toEqual(["念出来"]);
  await app.keyboard.press("enter");
  expect(app.texts("id:log")[0]).toContain('执行 reader/go {"text":"没有这个东西"}');
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  expect(app.value("id:search")).toBe("没有这个东西");
  expect(app.shows("没有找到“没有这个东西”，可以继续：")).toBe(false);
});

test("系统设置能搜到、能打开；分项最多三处；去处一直列在最后，能关掉", async () => {
  const link = (id: string) => `x-apple.systempreferences:com.apple.${id}`;
  const parts = ["Network?a", "Network?b", "Network?c", "Network?d"].map((id, i) => ({ id: link(id), kind: "system", title: `蓝牙分项 ${i + 1}`, path: "网络" }));
  const opened: string[] = [];
  const modules = { "Search.find": [{ id: link("BluetoothSettings"), kind: "system", title: "蓝牙", path: "" }, ...parts], "Shell.open": async (path: string) => (opened.push(path), true) };
  const app = await stage({}, modules);
  await app.type("id:search", "lanya");
  expect(chosen(app)).toEqual(["蓝牙"]);
  expect(["搜索结果", "网络", "蓝牙分项 3", "蓝牙分项 4", "继续处理“lanya”", "查词典", "4 个结果"].map((text) => app.shows(text))).toEqual([true, true, true, false, true, true, true]);
  await app.keyboard.press("enter");
  expect(opened).toEqual([link("BluetoothSettings")]);
  const less = await stage({ prefs: '{"always":false}' }, modules);
  await less.type("id:search", "lanya");
  expect(less.shows("继续处理“lanya”")).toBe(false);
});

test("市场里没装的也提出来；底栏写着回车做什么，点“操作”开菜单", async () => {
  const app = await stage({ stage: "market" }, { "Search.offers": ["atlas.ears"] });
  await app.type("id:search", "左半屏");
  expect(app.shows("role:button[执行]")).toBe(true);
  expect(app.shows("role:option[蓝牙耳机]")).toBe(true);
  expect(app.shows("应用市场中的工具")).toBe(true);
  await app.press("role:button[操作]");
  expect(inMenu(app)[0]).toBe("执行");
  await app.keyboard.press("escape");
  await app.type("id:search", "没有这个东西");
  await app.press("role:button[操作]");
  expect(inMenu(app)).toEqual(["安装", "在应用市场中搜索"]);
});

test("搜得到 Atlas 的设置：开关当场切，别的打开那一页的那一项", async () => {
  const app = await stage();
  await app.type("id:search", "右侧说明文字");
  expect(chosen(app)).toEqual(["右侧说明文字"]);
  await app.keyboard.press("enter");
  expect(JSON.parse(app.storage().prefs!)).toEqual({ side: false });
  expect(app.texts("id:log")).toEqual([""]); // 没关面板
  await app.keyboard.press("escape");
  await app.type("id:search", "行高");
  await app.keyboard.press("enter");
  expect(app.texts("id:log")[0]).toContain("关闭|设置 launcher pref.density");
});

test("认得出颜色和网址；颜色回车复制", async () => {
  const app = await stage();
  await app.type("id:search", "example.com/a");
  expect(chosen(app)).toEqual(["https://example.com/a"]);
  await app.keyboard.press("escape");
  await app.type("id:search", "#ff8800");
  await app.press("label:rgb(255 136 0)");
  expect(app.clipboard()).toContain("rgb(255 136 0)");
});

test("空着按 ↑ 找回上次搜的，再按是更早的", async () => {
  const app = await stage({ launcher: "{}", past: JSON.stringify(["左半", "右半"]) });
  await app.keyboard.press("up");
  expect(app.value("id:search")).toBe("左半");
  await app.keyboard.press("up");
  expect(app.value("id:search")).toBe("右半");
});

test("⌘K 里就地起别名、置顶、以后别显示", async () => {
  const app = await stage();
  await app.type("id:search", "左半屏");
  await app.keyboard.press("mod+k");
  await app.press("role:menuitem[设置别名…]");
  await app.type("id:quick-alias", "zz");
  await app.keyboard.press("enter");
  expect(JSON.parse(app.storage().aliases!)).toEqual({ "windows/left": "zz" });
  await app.keyboard.press("escape");
  await app.type("id:search", "zz");
  expect(chosen(app)).toEqual(["左半屏"]);
  await app.keyboard.press("mod+k");
  await app.press("role:menuitem[以后不再显示]");
  expect(JSON.parse(app.storage().prefs!).hidden).toEqual([{ id: "windows/left", title: "左半屏" }]);
  await app.keyboard.press("escape");
  await app.type("id:search", "左半屏");
  expect(chosen(app)).not.toContain("左半屏");
});

test("选中东西再打开：搜索框里有一小块，按 ↓ 列出能处理的，运行时带过去", async () => {
  const app = await stage({ stage: "takes", launcher: "{}" }, { "Shell.selectedText": async () => "一段话", "Tools.matching": [] });
  await app.host.send("panel", "shown");
  await app.waitFor("text:一段话");
  expect(app.shows("念出来")).toBe(false); // 打开还是只有搜索框
  await app.keyboard.press("down");
  expect(chosen(app)).toEqual([]);
  expect(app.shows("压小")).toBe(false); // 只收文件
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  expect(app.texts("id:log")[0]).toContain('执行 reader/go {"text":"一段话"}');
});

test("按键照设置：Esc 直接关，⌃J ⌃K 上下走，一次五行", async () => {
  const app = await stage({ prefs: JSON.stringify({ escape: "close", moves: "vim", rows: 5 }) });
  await app.type("id:search", "测试命令");
  await app.keyboard.press("ctrl+j");
  expect(chosen(app)).toEqual(["测试命令 2"]);
  await app.keyboard.press("ctrl+k");
  expect(chosen(app)).toEqual(["测试命令 1"]);
  await app.keyboard.press("escape");
  expect(app.texts("id:log")).toEqual(["关闭"]);
});

// 录下来的键只有真的 Mac 引擎才送到，这里只查打开就在录
test("⌘K 里录快捷键：不离开菜单，一打开就在录", async () => {
  const app = await stage();
  await app.type("id:search", "左半屏");
  await app.keyboard.press("mod+k");
  await app.press("role:menuitem[设置快捷键]");
  await app.waitFor("text:请按下快捷键");
  expect(app.shows("role:menuitem[设置别名…]")).toBe(false);
});

const apps = { "Search.find": [{ id: "/Applications/Visual Studio Code.app", kind: "app", title: "Visual Studio Code", path: "/Applications/Visual Studio Code.app" }] };
const found = (...names: string[]) => ({ "Search.files": async () => names.map((name) => ({ id: `/a/${name}`, kind: "file", title: name, path: `/a/${name}` })), "Search.find": [] });

test("应用能起别名、放上首页，从首页点开；位置里有空格也行", async () => {
  const opened: string[] = [];
  const app = await stage({}, { ...apps, "Shell.open": async (path: string) => opened.push(path) > 0 });
  await app.type("id:search", "vs");
  await app.keyboard.press("mod+k");
  await app.press("role:menuitem[设置别名…]");
  await app.type("id:quick-alias", "code");
  await app.keyboard.press("enter");
  const path = "/Applications/Visual Studio Code.app";
  expect(JSON.parse(app.storage().aliases!)).toEqual({ [path]: "code" });
  expect(JSON.parse(app.storage().things!)[path]).toEqual({ id: path, kind: "app", title: "Visual Studio Code", value: path });
  await app.keyboard.press("mod+k");
  await app.press("role:menuitem[添加到首页]");
  expect(saved(app).icons).toContain(path);
  await app.keyboard.press("escape");
  await app.press("role:button[Visual Studio Code]");
  expect(opened).toEqual([path]);
});

test("一个个拿上文件，换了搜的字也还在，一起交给工具", async () => {
  const app = await stage({ stage: "takes", launcher: "{}" }, { ...found("一.png", "二.png", "三.png") });
  await app.type("id:search", "图片");
  await app.waitFor("text:一.png");
  await app.keyboard.press("shift+down");
  await app.keyboard.press("shift+down");
  expect(chosen(app)).toEqual(["三.png"]);
  expect(app.shows("2 个文件")).toBe(true);
  await app.keyboard.press("mod+k");
  expect(app.shows("将这 2 个文件移到废纸篓")).toBe(false); // 三.png 没拿上，只对它自己
  await app.keyboard.press("escape");
  await app.keyboard.press("escape");
  await app.type("id:search", "别的");
  await app.keyboard.press("escape");
  expect(app.shows("2 个文件")).toBe(true);
  await app.keyboard.press("down");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  expect(app.texts("id:log")[0]).toContain('执行 reader/shrink {"files":["/a/一.png","/a/二.png"]}');
});

test("拿着文件时 Esc 先放下，再按才关", async () => {
  const app = await stage({ stage: "takes", launcher: "{}" }, { ...found("一.png") });
  await app.type("id:search", "图片");
  await app.waitFor("text:一.png");
  await app.keyboard.press("shift+down");
  await app.keyboard.press("escape");
  await app.keyboard.press("escape");
  expect([app.shows("一.png"), app.texts("id:log")[0]]).toEqual([false, ""]);
  await app.keyboard.press("escape");
  expect(app.texts("id:log")).toEqual(["关闭"]);
});

test("⌘O 直接列出能打开它的应用；⌘⏎ 在访达中显示", async () => {
  const done: string[] = [];
  const app = await stage({}, {
    ...found("一.png"), "Shell.openers": async () => [{ id: "/p", kind: "app", title: "预览", path: "/p" }, { id: "/q", kind: "app", title: "画图", path: "/q" }],
    "Shell.openWith": async (path: string, by: string) => done.push(`${path} ${by}`) > 0, "Shell.reveal": async (path: string) => done.push(path) > 0,
  });
  await app.type("id:search", "图片");
  await app.waitFor("text:一.png");
  await app.keyboard.press("mod+enter");
  await app.keyboard.press("mod+o");
  await app.waitFor("text:预览（默认）");
  await app.type("id:menu-search", "画");
  await app.keyboard.press("enter");
  expect(done).toEqual(["/a/一.png", "/a/一.png /q"]);
});

test("移到废纸篓：没移成的说清楚有几个", async () => {
  const app = await stage({}, { ...found("一.png", "二.png"), "Shell.trash": async (path: string) => (path.includes("一") ? "/废纸篓/一.png" : null) });
  await app.type("id:search", "图片");
  await app.waitFor("text:二.png");
  await app.keyboard.press("shift+down");
  await app.keyboard.press("shift+down");
  await app.keyboard.press("mod+k");
  await app.press("role:menuitem[将这 2 个文件移到废纸篓]");
  expect(app.texts("id:log")[0]).toContain("1 个项目未能移到废纸篓");
});

test("算过的留着，能找回；打 +10 接着上一个算", async () => {
  const app = await stage();
  await app.type("id:search", "1280*0.85");
  await app.keyboard.press("enter");
  expect(JSON.parse(app.storage().sums!)).toEqual([{ asked: "1280*0.85", text: "1,088", value: "1088" }]);
  await app.keyboard.press("escape");
  await app.type("id:search", "+12");
  expect(chosen(app)).toEqual(["1,100"]);
  expect(app.shows("1088+12")).toBe(true);
  await app.keyboard.press("escape");
  await app.type("id:search", "计算记录");
  await app.keyboard.press("enter");
  expect(app.shows("最近的计算结果")).toBe(true);
  await app.press("role:option[1,088]");
  expect(app.clipboard()).toBe("1088");
});

test("答案贴到光标处；没有权限就复制", async () => {
  const app = await stage({}, { "Shell.putText": async () => false });
  await app.type("id:search", "1+1");
  await app.keyboard.press("mod+enter");
  expect(app.clipboard()).toBe("2");
  expect(app.texts("id:log")[0]).toContain("未能粘贴，内容已复制");
});

test("“算过的”页里也能交给工具；输入框写着在哪里找", async () => {
  const app = await stage({ stage: "takes", launcher: "{}", sums: '[{"asked":"1+1","text":"2","value":"2"}]' });
  const hint = () => flat(app.accessibility()).map((n) => JSON.stringify(n)).join();
  await app.type("id:search", "计算记录");
  await app.keyboard.press("enter");
  expect(app.shows("最近的计算结果")).toBe(true);
  expect(hint()).toContain("搜索计算记录");
  await app.keyboard.press("down");
  await app.keyboard.press("mod+t");
  expect(app.shows("念出来")).toBe(true);
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  expect(app.texts("id:log")[0]).toContain('执行 reader/go {"text":"2"}');
});

test("打完一句话按 Tab 直接问 AI；打路径时还是进文件夹；关了就没有这回事", async () => {
  const asked = '执行 atlas.chat/chat {"text":"一加一","args":{"send":"yes"}}';
  const app = await stage({ stage: "chat" });
  expect(app.shows("id:askAi")).toBe(false); // 没打字时不提
  await app.type("id:search", "/Users");
  await app.wait(100);
  expect(app.shows("id:askAi")).toBe(false);
  await app.keyboard.press("escape");
  await app.type("id:search", "一加一");
  await app.waitFor("id:askAi");
  await app.keyboard.press("tab");
  expect(app.shows(asked)).toBe(true);
  const off = await stage({ stage: "chat", prefs: '{"askTab":false}' });
  await off.type("id:search", "一加一");
  await off.keyboard.press("tab");
  expect([off.shows("id:askAi"), off.shows(asked)]).toEqual([false, false]);
});

test("应用能卸载：交给“应用管理”打开这个应用的清单；停用了去打开它，没装就带去市场；系统的不给", async () => {
  const app = await stage({ stage: "manager" }, apps);
  const uninstall = async (on: App) => {
    await on.type("id:search", "vs");
    await on.keyboard.press("mod+k");
    await on.press("role:menuitem[卸载…]");
  };
  await uninstall(app);
  expect(app.texts("id:log")).toEqual(['执行 atlas.apps/desk {"id":"clean","text":"/Applications/Visual Studio Code.app"}']);
  const off = await stage({ stage: "managerOff" }, apps);
  await uninstall(off);
  expect(off.texts("id:log")[0]).toContain("它目前已停用");
  expect(off.shows("工具详情")).toBe(true);
  const none = await stage({}, { ...apps, "Tools.market": { time: 1, tools: [] }, "Search.offers": [] });
  await uninstall(none);
  expect(none.texts("id:log")[0]).toContain("卸载需要“应用管理”");
  expect(none.value("id:search")).toBe("应用管理");
  const system = await stage({ stage: "manager" }, { "Search.find": [{ id: "/System/Applications/Mail.app", kind: "app", title: "邮件", path: "/System/Applications/Mail.app" }] });
  await system.type("id:search", "mail");
  await system.keyboard.press("mod+k");
  expect(system.shows("role:menuitem[卸载…]")).toBe(false);
});

const inner = (asked: string[]) => ({
  "Search.files": async (text: string) => (asked.push(`名字 ${text}`), [{ id: "/a/名.txt", kind: "file", title: "名.txt", path: "/a/名.txt" }]),
  "Search.filesWith": async (text: string, only: { ends: string[] }) => (asked.push(`里面 ${text} ${only.ends.join()}`), text === "没有的" ? [] : [{ id: "/a/约.pdf", kind: "file", title: "约.pdf", path: "/a/约.pdf" }]),
  "Search.recentFiles": async () => [],
});
test("写了“内容:”才按里面的字找，平时不问；写明是内容对上的", async () => {
  const asked: string[] = [];
  const app = await stage({}, inner(asked));
  await app.type("id:search", "违约金");
  await app.waitFor("text:名.txt");
  expect(asked).toEqual(["名字 违约金"]);
  await app.keyboard.press("escape");
  await app.type("id:search", "内容：违约金 *.pdf");
  await app.waitFor("text:约.pdf");
  expect(asked.slice(1)).toEqual(["里面 违约金 pdf"]);
  for (const text of ["包含“违约金”的文件", "内容匹配", "1 个文件包含“违约金”"]) expect(app.shows(text)).toBe(true);
  expect(app.shows("名.txt")).toBe(false);
  await app.keyboard.press("escape");
  await app.type("id:search", "内容:违");
  expect(app.shows("请再输入一个字")).toBe(true);
  await app.keyboard.press("escape");
  await app.type("id:search", "content:没有的");
  expect([app.shows("正在查找文件内容…"), app.shows("没有文件包含“没有的”")]).toEqual([true, false]); // 没找完不说没有
  await app.waitFor("text:没有文件包含“没有的”");
});

test("从去处到“文件”页按里面的字找；换回按名字就不再问", async () => {
  const asked: string[] = [];
  const app = await stage({ prefs: JSON.stringify({ elsewhere: ["inside"] }) }, inner(asked));
  await app.type("id:search", "违约金");
  await app.press("role:option[按内容查找文件]");
  await app.waitFor("text:约.pdf");
  expect(app.value("id:search")).toBe("违约金");
  await app.nativeEvent("id:choice 查找方式", "change", { value: "name" });
  await app.waitFor("text:名.txt");
  expect(asked.at(-1)).toBe("名字 违约金");
});

test("别的系统上不提按里面的字找", async () => {
  const asked: string[] = [];
  const app = await stage({}, inner(asked), "linux");
  await app.type("id:search", "内容:违约金");
  await app.waitFor("text:名.txt");
  expect(asked).toEqual(["名字 内容:违约金"]);
  expect(app.shows("按内容查找文件")).toBe(false);
});

test("设置认别的叫法：打“热键”找到“快捷键”，写着是哪个词", async () => {
  const app = await stage();
  for (const [typed, want] of [["热键", "快捷键"], ["hotkeys", "快捷键"], ["开机启动", "登录时启动"], ["dark mode", "颜色"]] as const) {
    await app.type("id:search", typed);
    expect(app.shows(`role:option[${want}]`)).toBe(true);
    if (typed === "热键") expect([chosen(app), app.shows("热键")]).toEqual([["快捷键"], true]);
    await app.keyboard.press("escape");
  }
});
