import { expect, open, test } from "nsh/test";

const make = (id: string, kind: string, text: string, more = {}) =>
  ({ id, kind, text, name: "", source: "a.b", sourceName: "备忘录", ocr: null, at: Date.now() - 60_000 * Number(id), pinned: 0, size: 1200, width: null, height: null, ...more });
const items = [
  make("1", "text", "第一条"), make("2", "image", "", { width: 1280, height: 800, ocr: "图里的字" }), make("3", "color", "#2A7F9E"),
  make("4", "link", "https://nsh.dev"), make("5", "text", "置顶的", { pinned: 1 }),
];
type Shape = "caret" | "bottom" | "side";
const FRAMES = {
  caret: { shape: "caret", preview: "right", width: 350, height: 400, top: 44, end: 12 },
  bottom: { shape: "bottom", preview: "above", width: 1000, height: 232, top: 50, end: 12 },
  side: { shape: "side", preview: "left", width: 320, height: 640, top: 44, end: 40 },
};
/** 假的数据库：只认得这里要用的几句。 */
const answer = (steps: { sql: string }[]) =>
  steps.map(({ sql }) => {
    if (sql.includes("count(*)")) return [{ n: 1 }];
    if (!sql.includes("substr(text")) return [];
    return items.filter((item) => !sql.includes("WHERE pinned = 1") || item.pinned);
  });
async function shown(shape: Shape, before?: (app: Awaited<ReturnType<typeof open>>) => Promise<unknown>) {
  const did: string[] = [];
  const handlers = {
    "tool.ready": null, "tool.problem": null, "ui.set": null, "ui.toast": null, "widget.set": null, "settings.all": { look: shape, keep: "90", limit: 1024, ocr: false },
    "db.run": async (data: unknown) => answer(data as { sql: string }[]),
    "clipboard.watch": { access: "ok" }, "clipboard.keepOnly": null, "clipboard.image": null, "sync.follow": null, "sync.put": null, "sync.pull": null, "sync.forget": null, "sync.applied": null,
    "text.insert": async (data: unknown) => (did.push(JSON.stringify(data)), { copied: false }),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: shape === "bottom" ? 1000 : 700, height: 640, host: { handlers } });
  await app.host.send("window", FRAMES[shape]);
  await app.host.send("run", { command: "history", input: null });
  await before?.(app);
  await app.waitFor("role:option[第一条]");
  type Node = NonNullable<ReturnType<typeof app.accessibility>>;
  const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
  /** 现在显示成选中的那几条。 */
  const chosen = () => flat(app.accessibility()).filter((n) => n.role === "option" && n.selected).map((n) => n.name);
  return { app, did, chosen, key: (key: string) => app.host.send("key", { key }) };
}

for (const shape of ["caret", "bottom", "side"] as const) {
  test(`${shape}：刚打开没有选中项，也没有预览；按方向键才有；回车粘贴`, async () => {
    const { app, did, chosen, key } = await shown(shape);
    expect(chosen()).toEqual([]);
    expect(app.shows("回车 粘贴")).toBe(false);
    await key("enter");
    expect(did).toEqual([]);
    await key("down");
    await key("down");
    expect(chosen()).toEqual(["图片 1280 × 800"]);
    expect(app.shows("可搜索，按 ⌘T 复制")).toBe(true);
    await key("enter");
    expect(did.length).toBe(1);
    expect(did[0]).toContain('"id":"2"');
    await key("clear");
    expect(chosen()).toEqual([]);
    expect(app.shows("回车 粘贴")).toBe(false);
  });
}

test("⌘ 加数字直接粘贴；点一下选中，再点一下粘贴", async () => {
  const { app, did, chosen, key } = await shown("caret");
  await key("mod+4");
  expect(did[0]).toContain('"id":"4"');
  await app.press("role:option[第一条]");
  expect(chosen()).toEqual(["第一条"]);
  expect(did.length).toBe(1);
  await app.press("role:option[第一条]");
  expect(did[1]).toContain('"id":"1"');
});

test("按住连着按：内容还没读好时按的也算数", async () => {
  const { did, chosen, key } = await shown("caret", async (app) => {
    await app.host.send("key", { key: "down" });
    await app.host.send("key", { key: "down" });
  });
  expect(chosen()).toEqual(["图片 1280 × 800"]);
  await key("enter");
  expect(did[0]).toContain('"id":"2"');
});

test("置顶收成一行，点了只看置顶的", async () => {
  const { app } = await shown("caret");
  expect(app.shows("1 条")).toBe(true);
  await app.press("role:button[置顶 1 条]");
  await app.waitFor("text:置顶的");
  expect(app.count("role:option[第一条]")).toBe(0);
});

test("底边的按钮再点一次就看全部；左右键换卡片", async () => {
  const { app, chosen, key } = await shown("bottom");
  await key("right");
  await key("right");
  await key("left");
  expect(chosen()).toEqual(["第一条"]);
  await app.press("role:button[置顶]");
  expect(app.count("role:option[第一条]")).toBe(0);
  await app.press("role:button[置顶]");
  await app.waitFor("role:option[第一条]");
});
