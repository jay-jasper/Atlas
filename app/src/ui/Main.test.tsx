import { type App, expect, open, test } from "nsh/test";

type Node = NonNullable<ReturnType<App["accessibility"]>>;
const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
const selected = (app: App, role: string) => flat(app.accessibility()).filter((n) => n.role === role && n.selected).map((n) => n.name);

const stage = async (more: Record<string, unknown> = {}, platform: "macos" | "linux" = "macos") => {
  const app = await open("./Main.stage.tsx", { platform, locale: "zh-CN", width: 1040, height: 700, modules: { "atlas-native": { "Tools.syncStatus": null, "Tools.list": [], "Shell.accessibility": "none", ...more } } });
  await app.waitFor("text:5 个工具");
  return app;
};

test("概览：点常用命令就执行，没装的点安装", async () => {
  const app = await stage();
  await app.press("role:button[区域截图]");
  expect(app.shows("执行 shot/go")).toBe(true);
  expect(app.shows("还可以装上")).toBe(true);
  expect(app.shows("安装，录屏")).toBe(true);
  expect(app.shows("安装，翻译")).toBe(false); // 装了，只是停用
  await app.press("role:button[看看，录屏]");
  expect(app.shows("录一块或整屏，能暂停，断电也留着前半段")).toBe(true);
  expect(selected(app, "tab")).toEqual(["应用市场"]);
});

test("工具：左边挑一个，右边换成它；停用的不给打开", async () => {
  const sent: string[] = [];
  const app = await stage({ "Tools.send": (tool: string, name: string) => void sent.push(`${tool} ${name}`) });
  await app.press("role:tab[工具]");
  await app.press("role:option[剪贴板历史]");
  expect(app.shows("保留多久")).toBe(false); // 设置在工具自己的窗口里
  await app.press("role:button[样子和设置]");
  expect(sent).toContain("clips configure");
  await app.press("role:button[剪贴板历史]");
  expect(app.shows("执行 clips/list")).toBe(true);
  await app.press("role:option[翻译，已停用]");
  expect(app.shows("role:button[翻译选中的文字]")).toBe(false);
  await app.type("label:找工具或命令", "取色");
  expect(app.count("role:option")).toBe(1);
});

test("侧栏搜索：找得到设置和工具，回车去第一个", async () => {
  const app = await stage();
  await app.type("label:搜设置和工具", "同步文件夹");
  await app.type("label:搜设置和工具", "\n");
  expect(selected(app, "tab")).toEqual(["同步"]);
  await app.type("label:搜设置和工具", "计时");
  await app.press("role:button[计时器]");
  expect(selected(app, "option")).toEqual(["计时器"]);
});

test("市场：按类别看，搜不到时说清楚", async () => {
  const app = await stage();
  await app.press("role:tab[应用市场]");
  await app.press("role:radio[AI]");
  expect(app.shows("AI 对话")).toBe(true);
  expect(app.shows("安装，录屏")).toBe(false);
  await app.type("label:在市场里找", "录屏"); // 搜的是全部类别
  expect(app.shows("安装，录屏")).toBe(true);
  await app.type("label:在市场里找", "没有这个"); // 接着打
  expect(app.shows("市场里没有找到")).toBe(true);
});

test("市场：点开一个是它自己的页，后退还在原来那一类", async () => {
  const app = await stage();
  await app.press("role:tab[应用市场]");
  await app.press("role:radio[AI]");
  await app.press("role:button[看看，AI 对话]");
  for (const text of ["作者没写你的语言，这是 English 的介绍。", "First.", "Second.", "复制你选的结果"]) expect(app.shows(text)).toBe(true);
  expect(app.shows("role:radio[AI]")).toBe(false);
  await app.press("role:button[后退]");
  expect(app.shows("role:radio[AI]")).toBe(true);
  expect(app.shows("安装，录屏")).toBe(false);
  await app.press("role:radio[已安装]");
  expect(app.shows("设置，计时器")).toBe(true);
  expect(app.shows("安装，AI 对话")).toBe(false);
});

test("一个工具都没有时，每页都说能做什么", async () => {
  const app = await stage();
  await app.host.send("empty", null as never);
  await app.press("role:button[去市场看看] >> nth=0");
  expect(selected(app, "tab")).toEqual(["应用市场"]);
  await app.press("role:tab[工具]");
  expect(app.shows("还没有工具")).toBe(true);
});

test("快捷键页：每个工具都在，点开就能设", async () => {
  const saved: unknown[] = [];
  const app = await stage({ "Tools.setHotkey": (...one: unknown[]) => void saved.push(one) }, "linux"); // 离屏的 Mac 不把按键交给录键框
  await app.press("role:tab[快捷键]");
  expect(app.count("label:取色的快捷键")).toBe(1); // 只有一条命令，不用点开
  expect(app.count("label:清空剪贴板历史的快捷键")).toBe(0);
  await app.press("role:button[剪贴板历史]");
  expect(app.count("label:清空剪贴板历史的快捷键")).toBe(1);
  await app.press("label:取色的快捷键");
  await app.keyboard.press("k"); // 没带修饰键，不收
  expect(saved).toEqual([]);
  expect(app.shows("要带上 ⌘、⌥ 或 ⌃，不然打字时会碰到")).toBe(true);
  await app.keyboard.press("ctrl+alt+k");
  expect(saved).toEqual([["pick", "go", "ctrl+alt+k"]]);
});

test("安装页：建议的键先给用户看，被占的先空着，改过的才算数", async () => {
  const saved: unknown[] = [];
  const app = await stage({ "Tools.install": "board", "Tools.setHotkey": (...one: unknown[]) => void saved.push(one), "Tools.market": { time: 0, tools: [] } }, "linux");
  await app.host.send("install", null as never);
  expect(app.shows("支持的语言：简体中文、English、日本語")).toBe(true);
  expect(app.shows("建议的 Ctrl+Alt+A 已经给了“区域截图”，先空着")).toBe(true); // ctrl+alt+a 截图在用
  await app.press("label:打开看板的快捷键");
  await app.keyboard.press("ctrl+alt+k");
  expect(saved).toEqual([]);
  await app.press("role:button[安装看板]");
  expect(saved).toEqual([["board", "go", ""], ["board", "open", "ctrl+alt+k"]]);
});

test("装好页：权限就在这里定，另一个小窗不再问；定完能直接用", async () => {
  const granted: unknown[] = [];
  const app = await stage({ "Tools.install": "board", "Tools.market": { time: 0, tools: [] }, "Tools.setHotkey": null, "Tools.send": null, "Tools.grant": (...one: unknown[]) => void granted.push(one) });
  await app.host.send("needy", null as never);
  await app.press("role:button[安装看板]");
  expect(app.shows("看板装好了")).toBe(true);
  await app.host.send("ask", "clipboard.read" as never);
  expect(app.window("ask").state()).toBeNull(); // 没有再开授权小窗
  expect(app.count("role:button[允许，读剪贴板]")).toBe(1); // 首页也不再列一遍
  await app.press("role:button[允许，读剪贴板]");
  await app.press("role:button[不允许，在别的应用里输入文字]");
  expect(granted).toEqual([["board", "clipboard.read", true], ["board", "text.insert", false]]);
  for (const text of ["已允许", "没允许"]) expect(app.shows(text)).toBe(true); // 行还在，写着结果
  await app.press("role:button[打开看板] >> nth=1"); // 上面一条是同名的命令
  expect(app.texts("id:log")[0]).toBe("装完");
});

test("授权小窗：一个工具要几项就一起列，答完自己关", async () => {
  const app = await stage({ "Tools.list": [] });
  await app.host.send("needyIn", null as never);
  await app.host.send("ask", "clipboard.read" as never);
  await app.host.send("ask", "text.insert" as never);
  expect(app.window("ask").state()).not.toBeNull();
  expect(app.shows("“看板”要用 2 项权限")).toBe(true);
  await app.host.send("ask", "windows.control" as never);
  expect(app.shows("“看板”要用 3 项权限")).toBe(true);
});

test("概览：快捷键就在首页改；新的建议要点了才用", async () => {
  const saved: unknown[] = [];
  const app = await stage({ "Tools.setHotkey": (...one: unknown[]) => void saved.push(one) }, "linux");
  await app.host.send("suggest", null as never);
  await app.press("role:button[启用，打开看板]");
  await app.host.send("suggest", null as never); // 假的列表是空的，设一次就没了
  await app.press("role:button[不用，回到等我的]");
  await app.host.send("suggest", null as never);
  await app.press("label:区域截图的快捷键");
  await app.keyboard.press("ctrl+alt+k");
  expect(saved).toEqual([["board", "open", "ctrl+alt+b"], ["board", "go", ""], ["shot", "go", "ctrl+alt+k"]]);
  await app.host.send("suggest", null as never);
  await app.press("role:button[全部快捷键]");
  expect(app.count("label:取色的快捷键")).toBe(1);
});

test("快捷键页：能只看设过的，能按名字找", async () => {
  const app = await stage();
  await app.press("role:tab[快捷键]");
  await app.nativeEvent("id:choice 显示哪些", "change", { value: "set" });
  expect(app.count("label:区域截图的快捷键")).toBe(1);
  expect(app.count("label:取色的快捷键")).toBe(0);
  await app.nativeEvent("id:choice 显示哪些", "change", { value: "all" });
  await app.type("label:找命令", "计时");
  expect(app.count("label:新计时器的快捷键")).toBe(1);
});

test("去掉快捷键；起别名会记住，也告诉搜索", async () => {
  const saved: unknown[] = [];
  const names: { id: string; alias: string }[][] = [];
  const app = await stage({ "Tools.setHotkey": (...one: unknown[]) => void saved.push(one), "Search.setCommands": (all: never) => void names.push(all) });
  await app.press("role:tab[快捷键]");
  await app.type("label:区域截图的别名", "jt");
  expect(JSON.parse(app.storage().aliases!)).toEqual({ "shot/go": "jt" });
  expect(names.at(-1)!.find((one) => one.id === "shot/go")!.alias).toBe("jt");
  await app.press("role:button[去掉区域截图的快捷键]");
  expect(saved).toEqual([["shot", "go", ""]]);
});

test("启动器页：默认只有搜索框；换成首页就能挑卡片和命令，都会记住", async () => {
  const app = await stage();
  await app.press("role:tab[启动器]");
  expect(app.shows("只有搜索框，正在用")).toBe(true);
  expect(app.shows("role:switch[显示剪贴板历史卡片]")).toBe(false);
  await app.press("role:radio[控制台]");
  expect(JSON.parse(app.storage().launcher!).plain).toBe(false);
  const layout = () => JSON.parse(app.storage().home!).layouts.panel as { cards: { tool: string }[]; icons: string[] };
  await app.press("role:switch[显示剪贴板历史卡片]");
  expect(layout().cards).toEqual([]);
  const [first, second] = layout().icons;
  await app.press("role:button[把剪贴板历史往后挪]");
  expect(layout().icons.slice(0, 2)).toEqual([second, first]);
  await app.press("role:button[拿下剪贴板历史]");
  expect(layout().icons).not.toContain(first);
  await app.type("label:搜命令，放上首页", "清空");
  await app.press("role:button[放上首页，清空剪贴板历史]");
  expect(layout().icons.at(-1)).toBe("clips/new");
});

test("后退和前进", async () => {
  const app = await stage();
  await app.press("role:tab[通用]");
  await app.press("role:tab[外观]");
  await app.press("role:button[后退]");
  expect(selected(app, "tab")).toEqual(["通用"]);
  await app.press("role:button[前进]");
  expect(selected(app, "tab")).toEqual(["外观"]);
});

test("菜单栏面板：没有预选中的；方向键走，回车执行", async () => {
  const app = await stage();
  await app.host.send("menu", null as never);
  expect(selected(app, "menuitem")).toEqual([]);
  await app.keyboard.press("enter");
  expect(app.texts("id:log")[0] ?? "").toBe("");
  await app.keyboard.press("down");
  await app.keyboard.press("right");
  expect(selected(app, "menuitem")).toEqual(["区域截图"]);
  await app.keyboard.press("enter");
  expect(app.texts("id:log")[0]).toBe("执行 shot/go");
  await app.press("role:menuitem[主界面]");
  expect(app.texts("id:log")[0]).toBe("主界面 overview");
});

test("菜单栏面板：正在忙的写还剩多久", async () => {
  const app = await stage();
  await app.host.send("tool", { tool: "timer", name: "activity", data: { id: "a", title: "泡面", until: Date.now() + 90_500, progress: 0.4 } });
  await app.host.send("menu", null as never);
  expect(app.shows("1:30") || app.shows("1:31")).toBe(true);
});

test("换主题会记住，主界面马上跟着变", async () => {
  const app = await stage();
  await app.press("role:tab[外观]");
  expect(app.count("role:radio")).toBe(28); // 20 套主题，8 种强调色
  await app.press("label:金属彩箔");
  expect(app.shows("金属彩箔，正在用")).toBe(true);
  expect(app.storage().theme).toBe("foil");
  expect(app.spanStyle("text:通用")?.color).toBe("#f6edd9ff");
});

test("工具用自己配的样子，在它自己的界面里换，工具卡里不列 Atlas 的主题", async () => {
  const app = await stage();
  await app.press("role:tab[工具]");
  await app.press("role:option[剪贴板历史]");
  expect(app.shows("role:radio[霓虹光晕]")).toBe(false);
  const { chooseLook, lookNow, setBrought, skinOf } = await import("../state");
  const palette = { panel: "#fef9e6", text: "#2e2605", sub: "#665e3d", selected: "#f0e4b7", accent: "#af5b09" };
  setBrought({ clips: [{ id: "note", name: "便签", light: palette }, { id: "ink", name: "墨", dark: { ...palette, panel: "#111111" } }] });
  expect(skinOf("clips").colors.panel).toBe("#fef9e6");
  expect(skinOf("other").theme).toBe("system");
  chooseLook("clips", "ink");
  expect(skinOf("clips").dark).toBe(true);
  chooseLook("clips", "nope");
  expect(lookNow("clips")?.id).toBe("ink");
  chooseLook("clips", "follow");
  expect(skinOf("clips").theme).toBe("system");
});

test("换语言马上生效", async () => {
  const app = await stage();
  await app.press("role:tab[通用]");
  await app.nativeEvent("id:choice 语言", "change", { value: "en" });
  expect(app.shows("Open at login")).toBe(true);
  expect(app.storage().language).toBe("en");
  await app.nativeEvent("id:choice Language", "change", { value: "system" });
  expect(app.shows("登录时启动")).toBe(true);
});

test("同步文件夹：密码不对时说清楚，对了显示上次同步", async () => {
  let now: unknown = { folder: "/云盘", last: null, error: "sync:password" };
  const app = await stage({
    "Tools.syncUsed": true, "Tools.syncStatus": async () => now,
    "Tools.syncStart": async (folder: string, password: string) => {
      if (!password.endsWith("对的")) throw new Error("sync:password");
      now = { folder, last: Date.now(), error: null };
      return null;
    },
  });
  await app.press("role:tab[同步]");
  await app.waitFor("role:button[输入密码]");
  await app.press("role:button[输入密码]");
  await app.waitFor("text:输入这个文件夹的同步密码");
  await app.type("label:同步密码", "错的");
  await app.press("role:button[开始同步]");
  await app.waitFor("role:button[换成这个密码]");
  await app.type("label:同步密码", "对的");
  await app.press("role:button[开始同步]");
  await app.waitFor("role:button[停止同步]");
  expect(app.shows("/云盘\n上次同步：刚刚")).toBe(true);
});

test("选中文字后的小图标：默认关；打开才开始看，挑过的记住", async () => {
  const app = await stage({ "Shell.watchPicks": null });
  await app.host.send("speak", null as never);
  await app.press("role:tab[通用]");
  expect(app.shows("显示哪些")).toBe(false);
  expect(app.storage().picks).toBe(undefined);
  await app.press("role:switch[选中文字后显示小图标]");
  expect(app.shows("还没有能用的，先装翻译或朗读")).toBe(true);
  await app.press("role:button[挑选]");
  expect(app.menu()!.map((one) => one.label)).toEqual(["朗读  朗读"]);
  await app.chooseMenuItem("朗读  朗读");
  expect(JSON.parse(app.storage().picks!)).toEqual({ on: true, commands: ["speak/read"] });
});

test("工具在自己的界面里换快捷键：正用着才行，要带修饰键，不能动别的工具", async () => {
  const said: unknown[] = [];
  const saved: unknown[] = [];
  const app = await stage({ "Tools.choose": (...one: unknown[]) => void said.push(one[2]), "Tools.setHotkey": (...one: unknown[]) => void saved.push(one), "Shell.inFront": true, "Shell.dockIcon": null });
  const ask = async (name: string, data: object) => (await app.host.send("tool", { tool: "timer", name, data: { request: 1, ...data } } as never), await app.waitUntil(() => said.length > 0), said.pop());
  expect(await ask("hotkeyList", {})).toEqual([{ id: "new", title: "新计时器", keys: "", problem: null }]);
  expect(await ask("hotkey", { id: "new", keys: "ctrl+alt+t" })).toBe(false);
  await app.host.send("tool", { tool: "timer", name: "window", data: { open: true } } as never);
  expect(await ask("hotkey", { id: "new", keys: "t" })).toBe(false);
  expect(await ask("hotkey", { id: "../shot/go", keys: "ctrl+alt+t" })).toBe(false);
  expect(saved).toEqual([]);
  expect(await ask("hotkey", { id: "new", keys: "ctrl+alt+t" })).toBe(true);
  expect(saved).toEqual([["timer", "new", "ctrl+alt+t"]]);
});

test("工具只有用户刚用过才能加东西：大窗口正用着，或者用户开头的事刚做完，也算", async () => {
  const said: unknown[] = [];
  const app = await stage({ "Tools.choose": async (...one: unknown[]) => void said.push(one[2]), "Tools.saveCommand": null, "Shell.inFront": true, "Shell.dockIcon": null });
  const send = (name: string, data: unknown) => app.host.send("tool", { tool: "timer", name, data } as never);
  const asks = async () => (await send("command", { request: 1, id: "x", title: "x" }), await app.waitUntil(() => said.length > 0), said.pop());
  expect(await asks()).toBe(false);
  // 不是用户开的头，做完也不算
  await send("activity", { id: "a", title: "在录" });
  await send("activity", { id: "a", title: "" });
  expect(await asks()).toBe(false);
  await send("window", { open: true });
  expect(await asks()).toBe(true);
  await send("activity", { id: "a", title: "在录" });
  await send("window", { open: false });
  expect(await asks()).toBe(false);
  await send("activity", { id: "a", title: "" });
  expect(await asks()).toBe(true);
});

test("红绿灯：鼠标到侧栏最上面才出来，移开收回去", async () => {
  const seen: boolean[] = [];
  const app = await stage({ "Shell.trafficLights": (_: string, on: boolean) => { seen.push(on); return null; } });
  await app.hover("role:tab[工具]");
  await app.wait(500);
  expect(seen).toEqual([false]);
  await app.hover("id:top");
  await app.wait(500);
  expect(seen).toEqual([false, true]);
  await app.hover("role:tab[工具]");
  await app.wait(500);
  expect(seen).toEqual([false, true, false]);
});

test("侧栏搜到一项，过去以后“更多”自己打开；改过的能恢复", async () => {
  const app = await stage();
  await app.type("label:搜设置和工具", "一次几行");
  await app.press("role:button[一次几行]");
  expect(selected(app, "tab")).toEqual(["启动器"]);
  expect(app.shows("怎么显示")).toBe(true);
  await app.press("role:switch[预览]");
  expect(JSON.parse(app.storage().prefs!)).toEqual({ preview: false });
  await app.press("role:button[恢复默认，预览]");
  expect(JSON.parse(app.storage().prefs!)).toEqual({});
});

test("搜什么：能关掉一种，也能自己排", async () => {
  const app = await stage();
  await app.press("role:tab[启动器]");
  await app.press("role:switch[文件]");
  await app.nativeEvent("id:choice 怎么排", "change", { value: "mine" });
  expect(app.shows("同一种放在一起，按下面的顺序")).toBe(true);
  const saved = JSON.parse(app.storage().prefs!);
  expect([saved.order, saved.off]).toEqual(["mine", ["web", "file"]]);
});

test("自己配一套主题：马上用上，看不清会提醒，能删掉", async () => {
  const app = await stage();
  await app.press("role:tab[外观]");
  await app.press("role:button[配一套]");
  expect(app.storage().theme).toMatch(/^mine:/);
  await app.press("role:radio[文字]");
  await app.type("label:颜色编号", "x"); // 没写对的不算
  const before = JSON.parse(app.storage().prefs!).mine[0];
  expect(before.name).toBe("我的主题");
  await app.press("role:button[删除，我的主题]");
  await app.press("role:button[真的删除]");
  expect(app.storage().theme).toBe("system");
  expect(JSON.parse(app.storage().prefs!).mine).toBe(undefined);
});

test("连着做：加几步，试一次", async () => {
  const app = await stage();
  await app.press("role:tab[连着做]");
  await app.press("role:button[新建]");
  await app.type("label:搜命令、应用，或贴一个网址", "区域截图");
  await app.press("role:button[加上，区域截图]");
  await app.type("label:搜命令、应用，或贴一个网址", "example.com");
  await app.press("role:button[加上，https://example.com]");
  expect(JSON.parse(app.storage().prefs!).chains[0].steps.map((one: { kind: string }) => one.kind)).toEqual(["command", "open"]);
  await app.press("role:button[试一次，没起名字]");
  expect(app.texts("id:log")[0]).toContain("执行 chain:");
});

test("通知、键盘、备份、高级都打得开", async () => {
  const app = await stage({ "Tools.footprint": async () => ({ clips: { data: 2_000_000, memory: 30_000_000, on: true } }), "Shell.cache": async () => 5_000_000, "Shell.logFile": null, "Shell.keyboards": async () => [["abc", "ABC"]] });
  await app.press("role:tab[通知]");
  await app.press("role:switch[勿扰时段]");
  expect(app.shows("从")).toBe(true);
  await app.press("role:tab[键盘]");
  expect(app.shows("按 Esc")).toBe(true);
  await app.press("role:tab[备份]");
  await app.press("role:button[全部恢复默认]");
  expect(app.shows("再按一次，全部恢复")).toBe(true);
  await app.press("role:tab[高级]");
  await app.waitFor("text:5.0 MB");
  expect(app.shows("在运行、内存 30 MB、内容 2.0 MB")).toBe(true);
});
