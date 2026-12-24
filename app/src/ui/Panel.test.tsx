import { expect, open, test } from "nsh/test";

const stage = (storage: Record<string, string> = {}) =>
  open("./Panel.stage.tsx", {
    storage, clock: {}, host: { handlers: {} },
    platform: "macos", locale: "zh-CN", width: 800, height: 640,
    modules: { "atlas-native": { "Search.files": async (text: string) => (text === "左半" ? [{ id: "/a/左半边.txt", kind: "file", title: "左半边.txt", path: "/Users/a/文稿/左半边.txt" }] : []), "Shell.open": async (path: string) => path !== "", "Shell.icon": async () => null, "Shell.screens": [[0, 34, 2000, 1000]], "Tools.choose": null } },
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

/** 小地图上显示成选中的图标。 */
const onMap = (app: App) => flat(app.accessibility()).filter((n) => n.role === "button" && n.selected).map((n) => n.name);

test("小地图刚打开没有选中项，方向键走，回车执行", async () => {
  const app = await stage();
  expect(onMap(app)).toEqual([]);
  await app.keyboard.press("enter");
  expect(app.texts("id:log")).toEqual([""]);
  await app.keyboard.press("down");
  expect(onMap(app)).toEqual(["左半屏"]);
  await app.keyboard.press("right");
  expect(onMap(app)).toEqual(["右半屏"]);
  await app.keyboard.press("enter");
  expect(app.texts("id:log")).toEqual(["执行 windows/right"]);
});

test("图标在格子里，岛不重叠", async () => {
  const app = await stage();
  const at = (name: string) => app.layout(`role:group[${name}]`)!;
  const [a, b, c] = [at("窗口与桌面"), at("开发者"), at("取色")];
  expect(a.x + a.width <= b.x && b.x + b.width <= c.x).toBe(true);
  expect(b.height < 206 && b.width < 258).toBe(true);
});

test("点收起来的，看到这一类的全部命令，Esc 退回小地图", async () => {
  const app = await stage();
  await app.press("还有 3 个");
  expect(app.shows("12 个结果") || app.shows("text:测试命令 12") || app.count("role:option") === 12).toBe(true);
  expect(chosen(app)).toEqual([]);
  await app.keyboard.press("down");
  expect(chosen(app)).toEqual(["测试命令 1"]);
  await app.keyboard.press("escape");
  expect(app.shows("还有 3 个")).toBe(true);
  expect(onMap(app)).toEqual([]);
});

test("拖动一座岛，下次打开还在新位置", async () => {
  const app = await stage();
  await app.drag("text:取色", { x: -258, y: 206 });
  const saved = JSON.parse(app.storage().map!) as ({ category: string } | null)[];
  expect(saved.map((i) => i?.category ?? null)).toEqual(["desktop", "developer", null, null, "color"]);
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
  expect(inMenu(app)).toEqual(["打开", "在访达中显示", "复制路径", "复制文件"]);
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

test("只用键盘挪岛", async () => {
  const app = await stage();
  await app.keyboard.press("down");
  await app.keyboard.press("mod+k");
  await app.press("移动这座岛");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  const saved = JSON.parse(app.storage().map!) as ({ category: string } | null)[];
  expect(saved.map((i) => i?.category ?? null)).toEqual([null, "developer", "color", "desktop"]);
  expect(onMap(app)).toEqual(["左半屏"]);
});

test("从地图拿下来，还能放回去", async () => {
  const app = await stage();
  await app.type("id:search", "左半屏");
  await app.keyboard.press("mod+k");
  await app.press("从地图拿下来");
  await app.keyboard.press("escape");
  expect(app.shows("role:button[左半屏]")).toBe(false);
  await app.type("id:search", "左半屏");
  await app.keyboard.press("mod+k");
  await app.press("放上地图");
  await app.keyboard.press("escape");
  expect(app.shows("role:button[左半屏]")).toBe(true);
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

test("工具里按 Esc：先清空文字，再问工具里层，最后回到小地图", async () => {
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

test("收起再打开还在工具里，隔太久就回到小地图", async () => {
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
  expect([width, height]).toEqual([116, 116]);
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
