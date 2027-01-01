import { type App, expect, open, test } from "nsh/test";

type Node = NonNullable<ReturnType<App["accessibility"]>>;
const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
const selected = (app: App, role: string) => flat(app.accessibility()).filter((n) => n.role === role && n.selected).map((n) => n.name);

const stage = async (more: Record<string, unknown> = {}, platform: "macos" | "linux" = "macos", storage: Record<string, string> = {}) => {
  const app = await open("./Main.stage.tsx", { platform, storage, locale: "zh-CN", width: 1040, height: 700, modules: { "atlas-native": { "Tools.syncStatus": null, "Tools.list": [], "Shell.accessibility": "none", ...more } } });
  await app.waitFor("text:5 个工具");
  return app;
};

test("概览：点装着的工具就打开，旁边去管它；没装的点安装", async () => {
  const app = await stage();
  await app.press("role:button[截图]");
  expect(app.shows("执行 shot/go")).toBe(true);
  expect(app.shows("role:button[翻译]")).toBe(false); // 停用的不摆
  expect(app.shows("推荐安装")).toBe(true);
  expect(app.shows("安装，录屏")).toBe(true);
  expect(app.shows("安装，翻译")).toBe(false); // 装了，只是停用
  await app.press("role:button[了解更多，录屏]");
  expect(app.shows("录一块或整屏，能暂停，断电也留着前半段")).toBe(true);
  expect(selected(app, "tab")).toEqual(["应用市场"]);
});

test("工具：左边挑一个，右边换成它；停用的不给打开", async () => {
  const sent: string[] = [];
  const app = await stage({ "Tools.send": (tool: string, name: string) => void sent.push(`${tool} ${name}`) });
  await app.press("role:tab[工具]");
  await app.press("role:option[剪贴板历史]");
  expect(app.shows("保留多久")).toBe(false); // 设置在工具自己的窗口里
  await app.press("role:button[设置]");
  expect(sent).toContain("clips configure");
  await app.press("role:button[剪贴板历史]");
  expect(app.shows("执行 clips/list")).toBe(true);
  await app.press("role:option[翻译，已停用]");
  expect(app.shows("role:button[翻译选中的文字]")).toBe(false);
  await app.type("label:查找工具或命令", "取色");
  expect(app.count("role:option")).toBe(1);
});

test("侧栏搜索：找得到设置和工具，回车去第一个", async () => {
  const app = await stage();
  await app.type("label:搜索设置和工具", "同步文件夹");
  await app.type("label:搜索设置和工具", "\n");
  expect(selected(app, "tab")).toEqual(["同步"]);
  await app.type("label:搜索设置和工具", "计时");
  await app.press("role:button[计时器]");
  expect(selected(app, "option")).toEqual(["计时器"]);
});

test("侧栏搜索认别的叫法：整页的在前", async () => {
  const app = await stage();
  await app.type("label:搜索设置和工具", "热键");
  await app.type("label:搜索设置和工具", "\n");
  expect(selected(app, "tab")).toEqual(["快捷键"]);
});

test("快捷键页：常用又没有键的提一下；点了才设，不用的不再提，能整个关掉", async () => {
  const saved: unknown[] = [];
  const often = (count: number) => ({ count, last: 1 });
  const usage = JSON.stringify({ "timer/new": often(9), "pick/go": often(6), "clips/new": often(2), "shot/go": often(30), "off/go": often(50) });
  const app = await stage({ "Tools.setHotkey": (...one: unknown[]) => void saved.push(one) }, "macos", { usage });
  expect(app.shows("这些命令很常用，设置快捷键更方便")).toBe(false); // 概览里不提
  await app.press("role:tab[快捷键]");
  expect(app.shows("已使用 9 次")).toBe(true);
  // 有键的、用得少的、停用的都不提
  expect([app.count("role:button[使用此快捷键，新计时器]"), app.count("role:button[使用此快捷键，取色]"), app.texts("text:/^已使用 /").length]).toEqual([1, 1, 2]);
  expect(saved).toEqual([]);
  await app.press("role:button[不使用，取色]");
  expect(JSON.parse(app.storage().prefs!)).toEqual({ noKeys: ["pick/go"] });
  await app.press("role:button[使用此快捷键，新计时器]");
  expect(saved.length).toBe(1);
  expect((saved[0] as string[])[2]).not.toBe("ctrl+alt+a"); // 截图在用
  await app.press("role:switch[为常用命令建议快捷键]");
  expect(app.shows("这些命令很常用，设置快捷键更方便")).toBe(false);
});

test("市场：按类别看，搜不到时说清楚", async () => {
  const app = await stage();
  await app.press("role:tab[应用市场]");
  await app.press("role:radio[AI]");
  expect(app.shows("AI 对话")).toBe(true);
  expect(app.shows("安装，录屏")).toBe(false);
  await app.type("label:搜索应用市场", "录屏"); // 搜的是全部类别
  expect(app.shows("安装，录屏")).toBe(true);
  await app.type("label:搜索应用市场", "没有这个"); // 接着打
  expect(app.shows("应用市场中没有找到")).toBe(true);
});

test("市场：点开一个是它自己的页，后退还在原来那一类", async () => {
  const app = await stage();
  await app.press("role:tab[应用市场]");
  await app.press("role:radio[AI]");
  await app.press("role:button[了解更多，AI 对话]");
  for (const text of ["作者没有提供你所用语言的介绍，以下为 English", "First.", "Second.", "复制你选的结果"]) expect(app.shows(text)).toBe(true);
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
  await app.press("role:button[前往应用市场] >> nth=0");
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
  expect(app.shows("快捷键需要包含 ⌘、⌥ 或 ⌃，以免在输入时误触")).toBe(true);
  await app.keyboard.press("ctrl+alt+k");
  expect(saved).toEqual([["pick", "go", "ctrl+alt+k"]]);
});

test("安装页：建议的键先给用户看，被占的先空着，改过的才算数", async () => {
  const saved: unknown[] = [];
  const app = await stage({ "Tools.install": "board", "Tools.setHotkey": (...one: unknown[]) => void saved.push(one), "Tools.market": { time: 0, tools: [] } }, "linux");
  await app.host.send("install", null as never);
  expect(app.shows("支持的语言：简体中文、English、日本語")).toBe(true);
  expect(app.shows("建议的 Ctrl+Alt+A 已分配给“区域截图”，因此留空")).toBe(true); // ctrl+alt+a 截图在用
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
  expect(app.shows("已安装看板")).toBe(true);
  await app.host.send("ask", "clipboard.read" as never);
  expect(app.window("ask").state()).toBeNull(); // 没有再开授权小窗
  expect(app.count("role:button[允许，读取剪贴板]")).toBe(1); // 首页也不再列一遍
  await app.press("role:button[允许，读取剪贴板]");
  await app.press("role:button[不允许，在其他应用中输入文字]");
  expect(granted).toEqual([["board", "clipboard.read", true], ["board", "text.insert", false]]);
  for (const text of ["已允许", "未允许"]) expect(app.shows(text)).toBe(true); // 行还在，写着结果
  await app.press("role:button[打开看板] >> nth=1"); // 上面一条是同名的命令
  expect(app.texts("id:log")[0]).toBe("装完");
});

test("授权小窗：一个工具要几项就一起列，答完自己关", async () => {
  const app = await stage({ "Tools.list": [] });
  await app.host.send("needyIn", null as never);
  await app.host.send("ask", "clipboard.read" as never);
  await app.host.send("ask", "text.insert" as never);
  expect(app.window("ask").state()).not.toBeNull();
  expect(app.shows("“看板”需要 2 项权限")).toBe(true);
  await app.host.send("ask", "windows.control" as never);
  expect(app.shows("“看板”需要 3 项权限")).toBe(true);
});

test("快捷键页：新的建议本来就摊开，要点了才用", async () => {
  const saved: unknown[] = [];
  const app = await stage({ "Tools.setHotkey": (...one: unknown[]) => void saved.push(one) }, "linux");
  await app.press("role:tab[快捷键]");
  await app.host.send("suggest", null as never);
  await app.press("role:button[使用，打开看板]");
  await app.host.send("suggest", null as never); // 假的列表是空的，设一次就没了
  await app.press("role:button[不使用，回到等我的]");
  expect(saved).toEqual([["board", "open", "ctrl+alt+b"], ["board", "go", ""]]);
});

test("工具页：分栏里当场改快捷键，换一个工具还在同一栏；没有的栏不出现", async () => {
  const saved: unknown[] = [];
  const app = await stage({ "Tools.setHotkey": (...one: unknown[]) => void saved.push(one) }, "linux");
  await app.press("role:button[管理截图]");
  expect([selected(app, "tab"), selected(app, "option")]).toEqual([["工具"], ["截图"]]);
  expect(app.shows("role:radio[权限]")).toBe(false);
  await app.press("role:radio[快捷键]");
  await app.press("role:option[剪贴板历史]");
  expect(app.shows("label:清空剪贴板历史的快捷键")).toBe(true);
  await app.press("role:radio[权限]");
  expect(app.shows("记下你复制的内容")).toBe(true);
  await app.press("role:option[截图]"); // 它没有权限这一栏
  expect(app.shows("role:button[卸载，截图]")).toBe(true);
  await app.press("role:radio[快捷键]");
  await app.press("label:区域截图的快捷键");
  await app.keyboard.press("ctrl+alt+k");
  expect(saved).toEqual([["shot", "go", "ctrl+alt+k"]]);
});

test("快捷键页：能只看设过的，能按名字找", async () => {
  const app = await stage();
  await app.press("role:tab[快捷键]");
  await app.nativeEvent("id:choice 显示范围", "change", { value: "set" });
  expect(app.count("label:区域截图的快捷键")).toBe(1);
  expect(app.count("label:取色的快捷键")).toBe(0);
  await app.nativeEvent("id:choice 显示范围", "change", { value: "all" });
  await app.type("label:查找命令", "计时");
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
  await app.press("role:button[移除区域截图的快捷键]");
  expect(saved).toEqual([["shot", "go", ""]]);
});

test("启动器页：默认只有搜索框；换成首页就能挑卡片和命令，都会记住", async () => {
  const app = await stage();
  await app.press("role:tab[启动器]");
  expect(app.shows("仅搜索框，正在使用")).toBe(true);
  expect(app.shows("role:switch[显示剪贴板历史卡片]")).toBe(false);
  await app.press("role:radio[控制台]");
  expect(JSON.parse(app.storage().launcher!).plain).toBe(false);
  const layout = () => JSON.parse(app.storage().home!).layouts.panel as { cards: { tool: string }[]; icons: string[] };
  await app.press("role:switch[显示剪贴板历史卡片]");
  expect(layout().cards).toEqual([]);
  const [first, second] = layout().icons;
  await app.press("role:button[下移剪贴板历史]");
  expect(layout().icons.slice(0, 2)).toEqual([second, first]);
  await app.press("role:button[移除剪贴板历史]");
  expect(layout().icons).not.toContain(first);
  await app.type("label:搜索命令并添加到首页", "清空");
  await app.press("role:button[添加到首页，清空剪贴板历史]");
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
  expect(app.shows("金属彩箔，正在使用")).toBe(true);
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
  await app.waitFor("role:button[使用此密码作为新密码]");
  await app.type("label:同步密码", "对的");
  await app.press("role:button[开始同步]");
  await app.waitFor("role:button[停止同步]");
  expect(app.shows("/云盘\n上次同步：刚刚")).toBe(true);
});

test("选中文字后的小图标：默认关；打开才开始看，挑过的记住", async () => {
  const app = await stage({ "Shell.watchPicks": null });
  await app.host.send("speak", null as never);
  await app.press("role:tab[通用]");
  expect(app.shows("显示范围")).toBe(false);
  expect(app.storage().picks).toBe(undefined);
  await app.press("role:switch[选中文字后显示小图标]");
  expect(app.shows("还没有可用的工具，请先安装翻译或朗读")).toBe(true);
  await app.press("role:button[选择]");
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

test("刘海岛里的按钮：交回给原来的工具，没有的按钮不转；不重要的不列在正在忙的里", async () => {
  const sent: [string, string, unknown][] = [];
  const app = await stage({ "Tools.send": (tool: string, name: string, data: unknown) => void sent.push([tool, name, data]) });
  const send = (tool: string, name: string, data: unknown) => app.host.send("tool", { tool, name, data } as never);
  await send("shot", "activities", null);
  const button = { id: "next", title: "下一首", symbol: "forward.fill" };
  await send("timer", "activity", { id: "song", title: "在放的歌", quiet: true, image: "https://example.com/a.png", buttons: [button, button, button, button, { id: "" }] });
  const all = sent.filter(([tool, name]) => tool === "shot" && name === "activities").at(-1)![2] as { image?: string; buttons: unknown[] }[];
  expect([all.length, all[0]!.image, all[0]!.buttons]).toEqual([1, undefined, [button, button, button]]);
  expect(app.shows("在放的歌")).toBe(false);
  await send("shot", "activityButton", { of: "timer", id: "song", button: "next" });
  await send("shot", "activityButton", { of: "timer", id: "song", button: "delete" });
  expect(sent.filter(([, name]) => name === "activityButton")).toEqual([["timer", "activityButton", { id: "song", button: "next" }]]);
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
  await app.type("label:搜索设置和工具", "显示行数");
  await app.press("role:button[显示行数]");
  expect(selected(app, "tab")).toEqual(["启动器"]);
  expect(app.shows("显示方式")).toBe(true);
  await app.press("role:switch[预览]");
  expect(JSON.parse(app.storage().prefs!)).toEqual({ preview: false });
  await app.press("role:button[恢复默认，预览]");
  expect(JSON.parse(app.storage().prefs!)).toEqual({});
});

test("搜什么：能关掉一种，也能自己排", async () => {
  const app = await stage();
  await app.press("role:tab[启动器]");
  await app.press("role:switch[文件]");
  await app.nativeEvent("id:choice 排序方式", "change", { value: "mine" });
  expect(app.shows("同类结果放在一起，按下方的顺序排列")).toBe(true);
  const saved = JSON.parse(app.storage().prefs!);
  expect([saved.order, saved.off]).toEqual(["mine", ["file"]]);
});

test("自己配一套主题：马上用上，看不清会提醒，能删掉", async () => {
  const app = await stage();
  await app.press("role:tab[外观]");
  await app.press("role:button[新建主题]");
  expect(app.storage().theme).toMatch(/^mine:/);
  await app.press("role:radio[文字]");
  await app.type("label:颜色代码", "x"); // 没写对的不算
  const before = JSON.parse(app.storage().prefs!).mine[0];
  expect(before.name).toBe("我的主题");
  await app.press("role:button[删除，我的主题]");
  await app.press("role:button[确认删除]");
  expect(app.storage().theme).toBe("system");
  expect(JSON.parse(app.storage().prefs!).mine).toBe(undefined);
});

test("连着做：加几步，试一次", async () => {
  const app = await stage();
  await app.press("role:tab[连着做]");
  await app.press("role:button[新建]");
  await app.type("label:搜索命令和应用，或粘贴网址", "区域截图");
  await app.press("role:button[添加，区域截图]");
  await app.type("label:搜索命令和应用，或粘贴网址", "example.com");
  await app.press("role:button[添加，https://example.com]");
  expect(JSON.parse(app.storage().prefs!).chains[0].steps.map((one: { kind: string }) => one.kind)).toEqual(["command", "open"]);
  await app.press("role:button[试运行，未命名]");
  expect(app.texts("id:log")[0]).toContain("执行 chain:");
});

test("通知、键盘、备份、高级都打得开", async () => {
  const app = await stage({ "Tools.footprint": async () => ({ clips: { data: 2_000_000, memory: 30_000_000, on: true } }), "Shell.cache": async () => 5_000_000, "Shell.logFile": null, "Shell.keyboards": async () => [["abc", "ABC"]] });
  await app.press("role:tab[通知]");
  await app.press("role:switch[勿扰时段]");
  expect(app.shows("从")).toBe(true);
  await app.press("role:tab[键盘]");
  expect(app.shows("按 Esc 键时")).toBe(true);
  await app.press("role:tab[备份]");
  await app.press("role:button[全部恢复默认]");
  expect(app.shows("再按一次，全部恢复默认")).toBe(true);
  await app.press("role:tab[高级]");
  await app.waitFor("text:5.0 MB");
  expect(app.shows("运行中、内存 30 MB、内容 2.0 MB")).toBe(true);
});

test("快捷键页给应用配：搜一个加上，起别名，去掉", async () => {
  const mail = { id: "/Applications/Mail.app", kind: "app", title: "邮件", path: "/Applications/Mail.app" };
  const names: { id: string; alias: string }[][] = [];
  const app = await stage({ "Search.find": [mail], "Search.setCommands": (all: never) => void names.push(all) });
  await app.host.send("page", "shortcuts");
  await app.type("id:others", "mail");
  await app.press("label:添加，邮件");
  await app.type("label:邮件的别名", "yj");
  expect(names.at(-1)!.find((one) => one.id === mail.id)!.alias).toBe("yj");
  await app.press("label:移除“邮件”的快捷键和别名");
  expect([JSON.parse(app.storage().things!), JSON.parse(app.storage().aliases!)]).toEqual([{}, {}]);
  expect(app.shows("邮件")).toBe(false);
});

test("菜单栏图标页：小窗里留哪几样；工具的图标一个一个放；别家的能点开、配快捷键", async () => {
  const icons = [{ pid: 9, n: 0, app: "com.a", titles: ["网盘"], icon: "" }, { pid: 9, n: 1, app: "", titles: ["没编号的"], icon: "" }];
  const did: unknown[] = [];
  const app = await stage({ "Shell.accessibility": "allowed", "Tools.trays": { icons, silent: [] }, "Tools.pressTray": (one: never) => void did.push(one) });
  await app.host.send("bars", null as never);
  await app.host.send("page", "bar");
  await app.press("role:switch[搜索框]");
  await app.press("label:移除应用市场");
  expect(JSON.parse(app.storage().prefs!).barShows).toEqual(["busy", "quick", "main", "settings", "quit"]);
  await app.press("role:switch[计时器 · 番茄钟]");
  expect(JSON.parse(app.storage().bars!)).toEqual(["timer#pomodoro"]);
  await app.press("label:打开，网盘");
  expect(did).toEqual([{ pid: 9, n: 0, app: "com.a", name: "" }]);
  expect(app.count("label:设置快捷键，没编号的")).toBe(0); // 重开以后认不出，不给配
  await app.press("label:设置快捷键，网盘");
  await app.press("label:打开，网盘");
  expect(did[1]).toEqual({ app: "com.a", n: 0, name: "" });
  expect(Object.values(JSON.parse(app.storage().things!) as Record<string, { kind: string }>)[0]!.kind).toBe("tray");
});

/** 假的“AI”：存了什么记下来，接好的列表跟着变。 */
const fakeAi = (links: Record<string, unknown>[] = []) => {
  const did: unknown[] = [];
  let veil = true;
  const state = () => ({ links, main: links[0]?.id ?? null, spare: null, veil, picks: {}, week: {} });
  return {
    did,
    native: {
      "Ai.state": async () => state(), "Ai.usage": async () => [], "Ai.models": async () => [{ id: "big", name: "big" }, { id: "big-mini", name: "big-mini" }], "Ai.giveUp": null,
      "Ai.find": async () => ({ commands: [{ kind: "claude", signed: true, how: "plan" }, { kind: "codex", signed: false, how: null }, { kind: "agy", signed: true, how: null }], near: [] }),
      "Ai.tryKey": async (_: unknown, secret: string) => { did.push(["try", secret]); if (secret === "错的") throw new Error("ai:key:这把密钥不对"); return [{ id: "big", name: "big" }, { id: "big-mini", name: "big-mini" }]; },
      "Ai.save": async (id: string | null, given: Record<string, unknown>, secret: string | null) => { did.push(["save", given, secret]); links = id ? links.map((one) => (one.id === id ? { ...one, ...given } : one)) : [...links, { id: "new", tail: "", week: 0, ...given }]; return id ?? "new"; },
      "Ai.background": async () => null, "Ai.setSpare": async (id: string | null) => void did.push(["spare", id]), "Ai.setVeil": async (on: boolean) => { did.push(["veil", on]); veil = on; }, "Ai.pick": async (tool: string, id: string | null) => void did.push(["pick", tool, id]),
      "Ai.tryOut": async (id: string, text: string | null) => { did.push(["ask", id, text]); return "答好了"; }, "Ai.setMain": async (id: string) => void did.push(["main", id]),
    },
  };
};

test("“AI”页：电脑上找到的点一下就能用；没试过拦得住动手的命令不列", async () => {
  const { native, did } = fakeAi();
  const app = await stage(native);
  await app.press("role:tab[AI]");
  await app.waitFor("role:button[使用，Claude Code]");
  expect(["已安装，尚未登录", "未安装或未打开"].map((text) => app.shows(text))).toEqual([true, true]); // Codex 和本机的模型
  expect(app.shows("Antigravity")).toBe(false);
  await app.press("role:button[使用，Claude Code]");
  await app.wait(100);
  expect(did).toEqual([["save", { kind: "claude", preset: "claude-code", name: "Claude Code", base: "", how: "plan" }, ""]]);
  expect(app.shows("已连接")).toBe(true);
  expect(app.shows("当前默认")).toBe(true);
  await app.type("label:输入一句话试试", "一加一");
  await app.press("role:button[提问]");
  await app.waitFor("text:答好了 >> nth=0");
  expect(did.at(-1)).toEqual(["ask", "new", "一加一"]);
});

test("“AI”页：备用的、每天上限、模型多了能搜；接过的在“接更多”里点了是去看它", async () => {
  const link = (id: string, preset: string, name: string) => ({ id, kind: "openai", preset, name, base: "https://a.example.com", fast: "m1", good: "m1", tail: "3f9a", week: 2 });
  const { native, did } = fakeAi([link("a", "deepseek", "甲家"), link("b", "kimi", "乙家")]);
  const app = await stage({ ...native, "Ai.models": async () => Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, name: `m${i}` })) });
  await app.press("role:tab[AI]");
  await app.waitFor("role:button[乙家]");
  await app.nativeEvent("id:choice 无法使用时改用", "change", { value: "b" });
  await app.press("role:switch[发送前隐藏密钥、密码和邮箱]");
  await app.wait(50);
  expect(did.at(-1)).toEqual(["veil", false]);
  await app.press("role:button[乙家]");
  await app.nativeEvent("id:choice 每日提问上限", "change", { value: "50" });
  await app.press("role:button[快速模型，m1]");
  await app.type("label:查找模型", "m27");
  await app.press("role:button[m27]");
  await app.wait(50);
  expect(did).toEqual([["spare", "b"], ["veil", false], ["save", { cap: "50" }, null], ["save", { fast: "m27" }, null]]);
  await app.press("role:radio[连接更多]");
  await app.press("role:button[DeepSeek]");
  expect(app.shows("当前默认")).toBe(true);
});

test("“AI”页：密钥先试再存，不对就不存；快的和好的替用户挑好", async () => {
  const { native, did } = fakeAi();
  const app = await stage(native);
  await app.press("role:tab[AI]");
  await app.press("role:button[DeepSeek]");
  await app.type("label:密钥", "sk-ant-给错了");
  await app.press("role:button[连接]");
  await app.waitFor("text:这可能是 Claude 的密钥，因此没有发送。请在 Claude 中填写。");
  expect(did).toEqual([]);
  await app.clear("label:密钥");
  await app.type("label:密钥", "错的");
  await app.press("role:button[连接]");
  await app.waitFor("text:这把密钥不对");
  expect(did).toEqual([["try", "错的"]]);
  await app.clear("label:密钥");
  await app.type("label:密钥", "对的");
  await app.press("role:button[连接]");
  await app.wait(100);
  expect(did.slice(2)).toEqual([["save", { kind: "openai", preset: "deepseek", name: "DeepSeek", base: "https://api.deepseek.com/v1", fast: "big-mini", good: "big" }, "对的"]]);
});

test("第一次问用 AI：写明发给哪家；还没接的，允许以后带去接", async () => {
  for (const [links, said, button] of [[[{ id: "a", kind: "openai", name: "甲家", tail: "", week: 0 }], "甲家", "允许"], [[], "尚未连接", "允许并连接"]] as const) {
    const granted: unknown[] = [];
    const app = await stage({ ...fakeAi([...links]).native, "Tools.list": [], "Tools.send": null, "Tools.grant": (...one: unknown[]) => void granted.push(one) });
    await app.host.send("askerIn", null as never);
    await app.host.send("ask", "ai.ask" as never);
    await app.wait(100);
    expect(app.texts("role:button").includes(button)).toBe(true);
    expect(app.texts("role:group").join(" ").includes(said)).toBe(true);
    await app.press(`role:button[${button}] >> nth=0`);
    expect(granted).toEqual([["board", "ai.ask", true]]);
  }
});

test("换了语言：闲着的后台工具重开，还有程序在跑的不碰", async () => {
  const done: string[] = [];
  const app = await stage({ "Tools.stop": (id: string) => void done.push(`stop ${id}`), "Tools.send": (id: string, name: string) => void done.push(`${name} ${id}`) });
  await app.host.send("relearn", { busy: ["clips"] });
  await app.wait(1500);
  expect(done.filter((one) => /^(stop|start) /.test(one))).toEqual([]);
  await app.host.send("relearn", { busy: [] });
  await app.wait(1500);
  expect(done.filter((one) => /^(stop|start) /.test(one))).toEqual(["stop clips", "start clips"]);
});

test("应用市场：这台电脑装不了的不推荐，搜得到，写明原因、不能点；随应用带的更新就用它", async () => {
  const app = await stage({ "Search.offers": [], "Search.setOffers": null });
  await app.press("role:tab[应用市场]");
  const listed = (id: string, name: string, more: object) => ({ id, name, names: [name], summary: `${name}的介绍`, category: "files", repo: "a/b", official: false, version: "1.0.0", url: "", sha256: "", size: 1000, installed: false, update: false, added: 1, published: 1, extra: [], platforms: ["macos"], lacks: null, ...more });
  await app.host.send("market", [listed("win", "置顶窗口", { platforms: ["windows"], lacks: "system" }), listed("next", "新玩意", { lacks: "atlas" }), listed("ok", "改名", {}), listed("record", "录屏", { category: "recording", version: "0.9.0", summary: "旧的介绍" })] as never);
  await app.waitFor("role:group[改名]");
  expect(app.shows("role:group[置顶窗口]")).toBe(false);
  expect(app.shows("role:group[新玩意]")).toBe(false);
  expect(app.shows("旧的介绍")).toBe(false); // 市场上的比随应用带的旧
  await app.type("label:搜索应用市场", "置顶");
  expect(app.shows("仅支持 Windows")).toBe(true);
  expect(app.shows("role:button[安装，置顶窗口]")).toBe(false);
  await app.press("role:button[了解更多，置顶窗口]");
  expect(app.shows("系统，Windows")).toBe(true);
  expect(app.shows("仅支持 Windows")).toBe(true);
});

/** 假的门：答应过谁、开了什么记下来。 */
const fakeDoor = (guests: Record<string, unknown>[] = [], more: Record<string, unknown> = {}) => {
  const did: unknown[] = [];
  const log = (name: string) => async (...all: unknown[]) => void did.push([name, ...all]);
  return {
    did,
    native: {
      "Door.begin": async () => true, "Door.state": async () => ({ guests, sessions: [], log: [], ...more }), "Door.apps": async () => ({ apps: { claude: guests.length ? "here" : "none", codex: "none" }, copy: "{}" }),
      ...Object.fromEntries(["join", "admit", "remove", "switch", "askAgain", "setFolders", "decide", "clearLog", "setChains"].map((name) => [`Door.${name}`, log(name)])),
    },
  };
};
const claude = { id: "claude", name: "Claude Code", known: true, yes: true, live: true, folders: [], on: ["todo/list"], changed: [], quiet: [] };

test("让 AI 用 Atlas：没接 AI 也看得到；点连接就登记，打开一项，能看到交给 AI 的原文", async () => {
  const first = fakeDoor();
  let app = await stage({ ...fakeAi().native, ...first.native });
  await app.host.send("door", null as never);
  await app.press("role:tab[AI]");
  await app.press("role:radio[让 AI 用 Atlas]");
  await app.press("role:button[连接，Claude Code]");
  await app.wait(50);
  expect(first.did).toEqual([["join", "claude", true]]);
  const { native, did } = fakeDoor([claude], { sessions: [{ id: 7, who: "claude", name: "Claude Code", began: 1, steps: 2 }], log: [{ at: 1, who: "claude", name: "Claude Code", tool: "todo", ability: "list", ok: true }] });
  app = await stage({ ...fakeAi().native, ...native, "Door.steps": () => [{ tool: "todo", ability: "list", input: {}, from: {} }, { tool: "todo", ability: "add", input: { title: "买菜" }, from: {} }] });
  await app.host.send("door", null as never);
  await app.press("role:tab[AI]");
  await app.press("role:radio[让 AI 用 Atlas]");
  await app.waitFor("text:Claude Code 可以使用的功能");
  expect(["第三方工具", "仅查看、会提供私人内容", "新增内容、每次询问", "已完成"].map((text) => app.shows(text))).toEqual([true, true, true, true]);
  await app.press("role:switch[加一件待办]");
  await app.press("role:button[提供给 AI 的说明，加一件待办]");
  expect(app.shows("Add one.")).toBe(true);
  await app.press("role:button[存为“连着做”，Claude Code]");
  await app.waitFor("role:button[运行一次并保存]");
  await app.type("label:名称", "买菜");
  await app.press("role:button[运行一次并保存]");
  await app.wait(300);
  expect(did).toEqual([["switch", "claude", "todo/add", true]]);
  const [saved] = JSON.parse(app.storage().prefs!).chains;
  expect([saved.name, saved.steps.length, saved.steps[1].input]).toEqual(["买菜", 2, { title: { is: "fixed", value: "买菜" } }]);
});

test("AI 要做一件事：写真的内容；刚弹出来点了不算；对方不要了就撤掉；没有“以后都允许”的不显示", async () => {
  const { native, did } = fakeDoor([claude]);
  const app = await stage({ ...fakeAi().native, ...native });
  await app.host.send("door", null as never);
  const ask = (ask: number, more = {}) => app.host.send("tool", { tool: "", name: "doorAsk", data: { ask, who: "claude", guest: "Claude Code", tool: "todo", ability: "add", input: { title: "寄合同" }, files: [], quiet: true, read: [], label: null, ...more } } as never);
  await ask(1);
  await app.waitFor("text:寄合同");
  expect(["Claude Code 想在“待办”中执行操作", "role:button[始终允许]", "第三方工具"].map((text) => app.shows(text))).toEqual([true, true, true]);
  await app.press("role:button[允许]");
  expect(did).toEqual([]);
  await app.wait(700);
  await app.press("role:button[允许]");
  expect(did).toEqual([["decide", 1, "yes"]]);
  await ask(2, { quiet: false, files: ["/Users/me/a.png"], read: ["todo/list"] });
  await app.waitFor("text:需要使用的文件不在可直接使用的文件夹中");
  expect(app.shows("/Users/me/a.png")).toBe(true);
  expect([app.shows("role:button[始终允许]"), app.shows("刚刚读取过：看待办")]).toEqual([false, true]);
  await app.host.send("tool", { tool: "", name: "doorDrop", data: { ask: 2 } } as never);
  await app.wait(100);
  expect(app.shows("/Users/me/a.png")).toBe(false);
  expect(did.length).toBe(1);
});
