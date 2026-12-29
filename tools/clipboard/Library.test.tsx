import { expect, open, test } from "nsh/test";

const make = (id: string, kind: string, text: string, more = {}) =>
  ({ id, kind, text, name: "", source: "a", sourceName: "备忘录", ocr: null, at: Date.now() - 60_000 * Number(id), pinned: 0, size: 1200, width: null, height: null, ...more });
const items = [make("1", "text", "第一条"), make("2", "link", "https://nsh.dev/docs"), make("3", "color", "#2A7F9E", { source: "b", sourceName: "Figma" }), make("4", "text", "第四条")];

async function shown() {
  const did: string[] = [];
  const asked: { sql: string; params: unknown[] }[] = [];
  let left = items;
  const nothing = Object.fromEntries(["tool.ready", "tool.problem", "ui.set", "ui.toast", "ui.window", "widget.set", "clipboard.keepOnly", "clipboard.image", "sync.follow", "sync.put", "sync.pull", "sync.forget", "sync.applied"].map((name) => [name, null]));
  const handlers = {
    ...nothing, "settings.all": { look: "caret", keep: "90", limit: 1024, ocr: false, ignore: ["pw"] }, "clipboard.watch": { access: "ok" }, "settings.set": null, "settings.addApps": null, "commands.hotkeyList": [],
    "settings.apps": async (data: unknown) => ((data as { id: string }).id === "ignore" ? [{ id: "pw", name: "密码", icon: null }] : []),
    "clipboard.write": async (data: unknown) => void did.push(JSON.stringify(data)),
    "clipboard.forget": async (data: unknown) => void did.push(`忘掉 ${JSON.stringify(data)}`),
    "db.run": async (data: unknown) =>
      (data as { sql: string; params?: unknown[] }[]).map(({ sql, params = [] }) => {
        if (sql.startsWith("DELETE")) left = left.filter((item) => !JSON.stringify(params).includes(`${item.id}`));
        if (sql.includes("GROUP BY kind")) return [{ kind: "text", n: 2, pinned: 0, size: 2400 }, { kind: "link", n: 1, pinned: 0, size: 1200 }, { kind: "color", n: 1, pinned: 0, size: 1200 }];
        if (sql.includes("GROUP BY source")) return [{ source: "a", name: "备忘录", n: 3 }, { source: "b", name: "Figma", n: 1 }];
        if (!sql.includes("substr(text")) return [];
        asked.push({ sql, params });
        return left.filter((item) => !sql.includes("source = ?") || params.includes(item.source));
      }),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", host: { handlers } });
  await app.host.send("run", { command: "library", input: null });
  await app.waitFor("role:option[第一条]");
  type Node = NonNullable<ReturnType<typeof app.accessibility>>;
  const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
  const chosen = () => flat(app.accessibility()).filter((n) => n.role === "option" && n.selected).map((n) => n.name);
  return { app, did, asked, chosen };
}

test("刚打开什么都没选；按来源看只剩那个应用的", async () => {
  const { app, asked, chosen } = await shown();
  expect(chosen()).toEqual([]);
  expect(app.shows("4 条，一共占 5 KB")).toBe(true);
  await app.press("role:tab[Figma]");
  await app.waitUntil(() => app.count("role:option") === 1);
  expect(asked.at(-1)!.params).toContain("b");
});

test("⌘ 点多选，合并复制按从旧到新", async () => {
  const { app, did, chosen } = await shown();
  await app.press("role:option[第一条]");
  expect(app.count("role:button[合并复制]")).toBe(0);
  await app.keyboard.down("mod");
  await app.press("role:option[第四条]");
  await app.keyboard.up("mod");
  expect(chosen()).toEqual(["第一条", "第四条"]);
  expect(app.shows("选了 2 条")).toBe(true);
  await app.press("role:button[合并复制]");
  expect(did).toEqual(['{"ids":["4","1"]}']);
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
  await app.press("role:button[去掉 密码]");
  expect(saved()).toEqual([{ id: "look", value: "side" }, { id: "keep", value: "7" }, { id: "limit", value: 512 }, { id: "ignore", value: [] }]);
  await app.press("role:button[加应用，从这些应用复制的]");
  expect(app.host.calls().filter((one) => one.name === "settings.addApps").map((one) => one.data)).toEqual([{ id: "plainFrom" }]);
  await app.press("role:tab[全部]");
  await app.waitFor("role:option[第一条]");
});
