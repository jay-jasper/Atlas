import { expect, open, test } from "nsh/test";

const make = (id: string, kind: string, text: string, more = {}) =>
  ({ id, kind, text, name: "", source: "a", sourceName: "备忘录", ocr: null, at: Date.now() - 60_000 * Number(id), pinned: 0, size: 1200, width: null, height: null, ...more });
const items = [make("1", "text", "第一条"), make("2", "link", "https://nsh.dev/docs"), make("3", "color", "#2A7F9E", { source: "b", sourceName: "Figma" }), make("4", "text", "第四条")];

async function shown(start = items, more: Record<string, unknown> = {}) {
  const did: string[] = [];
  const asked: { sql: string; params: unknown[] }[] = [];
  let left = start;
  let gone: typeof start = [];
  let keys: { id: string; keys: string; problem: null }[] = [];
  let made: { id: string; name: string; at: number; n: number }[] = [];
  const nothing = Object.fromEntries(["tool.ready", "tool.problem", "ui.set", "ui.toast", "ui.window", "widget.set", "clipboard.keepOnly", "clipboard.drag", "clipboard.image", "clipboard.icons", "menuBar.menu", "sync.follow", "sync.put", "sync.pull", "sync.forget", "sync.applied"].map((name) => [name, null]));
  const handlers = {
    ...nothing, "settings.all": { look: "caret", keep: "90", limit: 1024, ocr: false, ignore: ["pw"] }, "clipboard.watch": { access: "ok" }, "settings.set": null, "settings.addApps": null, "commands.hotkeyList": async () => keys,
    "commands.save": async (data: unknown) => (did.push(`命令 ${JSON.stringify(data)}`), true), "commands.delete": async (data: unknown) => ((keys = []), did.push(`去掉 ${JSON.stringify(data)}`), true),
    "commands.setHotkey": async (data: unknown) => (did.push(`键 ${JSON.stringify(data)}`), true),
    "settings.apps": async (data: unknown) => ((data as { id: string }).id === "ignore" ? [{ id: "pw", name: "密码", icon: null }] : []),
    "clipboard.write": async (data: unknown) => void did.push(JSON.stringify(data)),
    "clipboard.forget": async (data: unknown) => void did.push(`忘掉 ${JSON.stringify(data)}`),
    "text.insert": async (data: unknown) => (did.push(`粘贴 ${JSON.stringify(data)}`), { copied: false }),
    "db.run": async (data: unknown) =>
      (data as { sql: string; params?: unknown[] }[]).map(({ sql, params = [] }) => {
        const named = (item: { id: string }) => (JSON.parse(String(params[0] ?? "[]")) as string[]).includes(item.id);
        if (sql.startsWith("INSERT INTO gone")) gone = left.filter(named);
        if (sql.startsWith("INSERT OR IGNORE INTO items SELECT")) left = [...left, ...gone].sort((a, b) => b.at - a.at);
        if (sql.startsWith("DELETE FROM gone")) gone = [];
        else if (sql.startsWith("DELETE")) left = left.filter((item) => !JSON.stringify(params).includes(`${item.id}`));
        if (sql.startsWith("INSERT INTO item_groups")) made.push({ id: String(params[0]), name: String(params[1]), at: 1, n: 0 });
        if (sql.startsWith("UPDATE items SET group_id = ?1")) did.push(`分组 ${params[1]}`);
        if (sql.includes("FROM item_groups g")) return made.map((one) => ({ ...one }));
        if (sql.startsWith("SELECT count(*)")) return [{ n: left.length }];
        if (sql.includes("GROUP BY kind")) return [{ kind: "text", n: 2, pinned: 0, size: 2400 }, { kind: "link", n: 1, pinned: 0, size: 1200 }, { kind: "color", n: 1, pinned: 0, size: 1200 }];
        if (sql.includes("GROUP BY source")) return [{ source: "a", name: "备忘录", n: 3 }, { source: "b", name: "Figma", n: 1 }];
        if (sql.startsWith("SELECT id FROM gone")) return gone.map(({ id }) => ({ id }));
        if (!sql.includes("substr(text")) return [];
        if (sql.endsWith("WHERE id = ?")) return left.filter((item) => item.id === params[0]);
        asked.push({ sql, params });
        return left.filter((item) => !sql.includes("source = ?") || params.includes(item.source)).slice(0, Number(/LIMIT (\d+)/.exec(sql)?.[1] ?? 500));
      }),
    ...more,
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", host: { handlers } });
  await app.host.send("run", { command: "library", input: null });
  await app.waitFor("role:option[第一条]");
  type Node = NonNullable<ReturnType<typeof app.accessibility>>;
  const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
  const chosen = () => flat(app.accessibility()).filter((n) => n.role === "option" && n.selected).map((n) => n.name);
  return { app, did, asked, chosen };
}

test("刚打开什么都没选；只看某个应用的、某一类的，能叠着筛", async () => {
  const { app, asked, chosen } = await shown();
  expect(chosen()).toEqual([]);
  expect(app.shows("4 条，共 5 KB")).toBe(true);
  await app.press("role:button[来自Figma]");
  await app.waitUntil(() => app.count("role:option") === 1);
  expect(asked.at(-1)!.params).toContain("b");
  await app.press("role:button[颜色]");
  await app.waitUntil(() => asked.at(-1)!.params.includes("color"));
  expect(asked.at(-1)!.params).toContain("b");
  await app.press("role:button[来自Figma]");
  await app.waitUntil(() => !asked.at(-1)!.params.includes("b"));
  expect(asked.at(-1)!.params).toContain("color");
});

test("⌘ 点多选，照点的先后；全选是从旧到新", async () => {
  const { app, did, chosen } = await shown();
  await app.press("role:option[第一条]");
  expect(app.count("role:button[合并复制]")).toBe(0);
  await app.keyboard.down("mod");
  await app.press("role:option[第四条]");
  await app.keyboard.up("mod");
  expect(chosen()).toEqual(["第一条", "第四条"]);
  expect(app.shows("已选择 2 条")).toBe(true);
  await app.press("role:button[合并复制]");
  expect(did).toEqual(['{"ids":["1","4"]}']);
  await app.keyboard.press("mod+a");
  await app.press("role:button[合并复制]");
  expect(did.at(-1)).toBe('{"ids":["4","3","2","1"]}');
  await app.press("role:option[第一条]");
  await app.keyboard.down("mod");
  await app.press("role:option[第四条]");
  await app.keyboard.up("mod");
  await app.keyboard.down("mod");
  await app.press("role:option[第一条]");
  expect(chosen()).toEqual(["第四条"]);
});

test("设置：Atlas 叫它打开就到这一页；点了就存，去掉应用只去掉那一个", async () => {
  const { app } = await shown();
  const saved = () => app.host.calls().filter((one) => one.name === "settings.set").map((one) => one.data);
  await app.host.send("configure", null as never);
  await app.waitFor("text:密码");
  await app.press("role:radio[侧边竖条]");
  await app.press("role:radio[1 周]");
  await app.press("role:radio[512 MB]");
  await app.press("role:button[移除 密码]");
  expect(saved()).toEqual([{ id: "look", value: "side" }, { id: "keep", value: "7" }, { id: "limit", value: 512 }, { id: "ignore", value: [] }]);
  await app.press("role:button[添加应用，从以下应用复制的内容]");
  expect(app.host.calls().filter((one) => one.name === "settings.addApps").map((one) => one.data)).toEqual([{ id: "plainFrom" }]);
  await app.press("role:tab[全部]");
  await app.waitFor("role:option[第一条]");
});

test("超过 500 条：数字是全部的，翻到底接着读下一批", async () => {
  const { app, asked } = await shown(Array.from({ length: 1200 }, (_, i) => make(String(i + 1), "text", i ? `第 ${i + 1} 条` : "第一条")));
  await app.waitFor("text:1200 条，共 5 KB");
  const last = () => Number(/LIMIT (\d+)/.exec(asked.at(-1)!.sql)![1]);
  expect(last()).toBe(500);
  await app.wheel("role:listbox", { y: 100_000 });
  await app.waitUntil(() => last() === 1000);
  await app.wheel("role:listbox", { y: 100_000 });
  await app.waitUntil(() => last() === 1500);
  await app.wheel("role:listbox", { y: 200_000 });
  await app.waitFor("role:option[第 1200 条]");
});

test("没选时回车什么都不做；方向键挑，回车粘贴", async () => {
  const { app, did, chosen } = await shown();
  await app.keyboard.press("enter");
  expect(did).toEqual([]);
  await app.keyboard.press("right");
  expect(chosen()).toEqual(["第一条"]);
  await app.keyboard.press("right");
  expect(chosen()).toEqual(["https://nsh.dev/docs"]);
  await app.keyboard.press("left");
  await app.keyboard.press("enter");
  expect(did.map((one) => one.slice(0, 12))).toEqual(['粘贴 {"id":"1"']);
});

test("不准替用户粘贴时，放进剪贴板再说明", async () => {
  const { app, did } = await shown(items, { "text.insert": async () => { throw new Error("denied:accessibility"); } });
  await app.press("role:option[第一条]");
  await app.keyboard.press("enter");
  await app.waitUntil(() => did.length > 0);
  expect(did.map((one) => one.slice(0, 9))).toEqual(['{"id":"1"']);
  expect(JSON.stringify(app.host.calls().filter((one) => one.name === "ui.toast"))).toContain("内容已复制，请按 ⌘V");
});

test("右键和小窗能做的一样；放进新分组", async () => {
  const { app, did } = await shown();
  await app.rightClick("role:option[https://nsh.dev/docs]");
  const names = app.menu()!.map((one) => one.label).filter(Boolean);
  for (const name of ["粘贴", "粘贴为纯文本", "打开链接", "置顶", "添加到分组", "编辑后粘贴", "粘贴为 Markdown", "存为文字片段", "删除"]) expect(names).toContain(name);
  await app.chooseMenuItem("添加到分组");
  await app.chooseMenuItem("新建分组");
  await app.type("label:分组名称", "资料");
  await app.keyboard.press("enter");
  await app.waitFor("role:tab[资料]");
  expect(did).toEqual(['分组 ["2"]']);
});

test("按日期看", async () => {
  const { app, asked } = await shown();
  await app.press("role:button[不限时间]");
  await app.chooseMenuItem("今天");
  await app.waitUntil(() => asked.at(-1)!.sql.includes("at >= ?"));
  expect(asked.at(-1)!.params).toEqual([new Date().setHours(0, 0, 0, 0)]);
});

test("设成不记：像密钥的连内容也删掉，普通的照记", async () => {
  const token = `ghp_${"a1B2".repeat(9)}`;
  const { app, did } = await shown(items, { "settings.all": { look: "caret", secrets: "skip" } });
  const copy = (id: string, text: string) => app.host.send("clipboard.changed", { id, kind: "text", text, source: "a", sourceName: "备忘录", size: 40, width: null, height: null });
  await copy("k", token);
  await copy("n", "普通的一句");
  await app.waitUntil(() => did.length > 0);
  expect(did).toEqual(['忘掉 {"ids":["k"]}']);
  const inserted = JSON.stringify(app.host.calls().filter((one) => one.name === "db.run"));
  expect([inserted.includes(token), inserted.includes("普通的一句")]).toEqual([false, true]);
});

test("删错了能撤销；没撤销，下一次删的时候上一批才真的删", async () => {
  const { app, did } = await shown();
  await app.press("role:option[第一条]");
  await app.keyboard.press("backspace");
  await app.waitFor("text:已删除 1 条");
  expect([app.count("role:option"), did]).toEqual([3, []]);
  await app.keyboard.press("mod+z");
  await app.waitFor("role:option[第一条]");
  expect(app.shows("已删除 1 条")).toBe(false);
  await app.press("role:option[第一条]");
  await app.keyboard.press("backspace");
  await app.waitUntil(() => app.count("role:option") === 3);
  await app.press("role:option[第四条]");
  await app.keyboard.press("backspace");
  await app.waitUntil(() => did.length > 0);
  expect(did).toEqual(['忘掉 {"ids":["1"]}']);
});

test("空格看大图，再按收起；⌘C 复制选中的", async () => {
  const { app, did } = await shown();
  await app.press("role:option[第四条]");
  await app.keyboard.press("space");
  await app.waitFor("role:button[关闭预览]");
  await app.keyboard.press("space");
  await app.waitUntil(() => app.count("role:button[关闭预览]") === 0);
  await app.keyboard.press("mod+c");
  await app.waitUntil(() => did.length > 0);
  expect(did[0]!.slice(0, 9)).toBe('{"id":"4"');
});

test("取消置顶，它的快捷键一起去掉", async () => {
  const { app, did } = await shown([make("1", "text", "第一条", { pinned: 1 })], { "commands.hotkeyList": [{ id: "paste-1", keys: "ctrl+alt+1", problem: null }] });
  await app.press("role:option[第一条]");
  await app.press("role:button[取消置顶]");
  await app.waitUntil(() => did.length > 0);
  expect(did).toEqual(['去掉 {"id":"paste-1"}']);
});

test("改短保留时间：会删东西就先说几条，点了才改；不删的直接改", async () => {
  const base = { "settings.all": { look: "caret", keep: "90", limit: 1024 } };
  const { app } = await shown(items, {
    ...base, "db.run": async (data: unknown) => (data as { sql: string; params: number[] }[]).map(({ sql, params }) =>
      sql.includes("sum(size) OVER") ? (params[0]! > Date.now() - 8 * 86_400_000 ? [{ id: "1" }, { id: "2" }] : []) : sql.includes("substr(text") ? items : []),
  });
  const saved = () => app.host.calls().filter((one) => one.name === "settings.set").map((one) => one.data);
  await app.host.send("configure", null as never);
  await app.waitFor("role:radio[1 周]");
  await app.press("role:radio[1 周]");
  await app.waitFor("text:更改后会立即删除 2 条，无法恢复");
  expect(saved()).toEqual([]);
  await app.press("role:button[取消]");
  await app.press("role:radio[1 年]");
  await app.waitUntil(() => saved().length === 1);
  await app.press("role:radio[1 周]");
  await app.press("role:button[更改并删除]");
  await app.waitUntil(() => saved().length === 2);
  expect(saved()).toEqual([{ id: "keep", value: "365" }, { id: "keep", value: "7" }]);
});

test("总是纯文本：文字去掉格式，几条一起也算；图片和文件不动", async () => {
  const mixed = [make("1", "text", "第一条"), make("2", "text", "第二条"), make("3", "file", "/a/表.pdf")];
  const { app, did } = await shown(mixed, { "settings.all": { look: "caret", plainAll: true } });
  await app.press("role:option[第一条]");
  await app.keyboard.press("enter");
  await app.press("role:option[表.pdf]");
  await app.keyboard.press("enter");
  await app.press("role:option[第一条]");
  await app.keyboard.down("mod");
  await app.press("role:option[第二条]");
  await app.keyboard.up("mod");
  await app.press("role:button[合并粘贴]");
  await app.waitUntil(() => did.length === 3);
  expect(did.map((one) => (JSON.parse(one.slice(3)) as { plain?: boolean }).plain ?? false)).toEqual([true, false, true]);
});
test("菜单栏中键：最近一条用纯文本粘贴", async () => {
  const { app, did } = await shown();
  await app.host.send("barMiddle", {} as never);
  await app.waitUntil(() => did.some((one) => one.startsWith("粘贴 ")));
  const pasted = JSON.parse(did.find((one) => one.startsWith("粘贴 "))!.slice(3));
  expect([pasted.id, pasted.plain]).toEqual(["1", true]);
});
