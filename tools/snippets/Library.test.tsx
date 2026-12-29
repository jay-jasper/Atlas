import { expect, open, test } from "nsh/test";

type Row = Record<string, string | number | null>;
const row = (id: string, name: string, body: string, more: Row = {}): Row => ({ id, name, body, rich: 0, keyword: "", tags: "", pinned: 0, updated: 100 - Number(id), used: 0, deleted: null, apps: "", cased: 0, ...more });

/** 假的数据库：只认得片段库用到的几句。 */
async function shown(start?: Row[], more: Record<string, unknown> = {}, storage: Record<string, string> = {}) {
  const rows = start ?? [row("1", "地址", "上海市", { keyword: ";dz" }), row("2", "签名", "祝好"), row("3", "旧的", "不要了", { deleted: Date.now() })];
  const run = (steps: { sql: string; params?: (string | number | null)[] }[]) => steps.map(({ sql, params: p = [] }) => {
    const found = rows.find((r) => r.id === p[0]);
    if (sql.startsWith("INSERT INTO snippets")) {
      const next = { name: p[1]!, body: p[2]!, rich: Number(p[3]), keyword: p[4]!, tags: p[5]!, updated: p[6]!, apps: p[8]!, cased: Number(p[9]) };
      found ? Object.assign(found, next) : rows.push(row(String(p[0]), "", "", next));
    } else if (sql.startsWith("UPDATE") && sql.includes("deleted = ?2")) Object.assign(found!, { deleted: p[1] });
    else if (sql.startsWith("UPDATE") && sql.includes("deleted = NULL")) Object.assign(found!, { deleted: null, keyword: p[1] });
    else if (sql.startsWith("UPDATE") && sql.includes("pinned = ?2")) Object.assign(found!, { pinned: Number(p[1]) });
    else if (sql.startsWith("SELECT id, name")) return rows.map((r) => ({ ...r }));
    return [];
  });
  const nothing = Object.fromEntries(["tool.ready", "tool.problem", "tool.alive", "ui.set", "ui.toast", "ui.window", "sync.follow", "sync.put", "text.watch", "text.triggers", "triggers.set"].map((name) => [name, null]));
  const app = await open("./App.tsx", {
    platform: "macos", locale: "zh-CN", width: 1120, height: 720, storage,
    host: { handlers: { ...nothing, "settings.all": {}, "settings.set": null, "settings.apps": [], "commands.hotkeyList": [], "db.run": async (steps: unknown) => run(steps as never), ...more } },
  });
  await app.host.send("run", { command: "library", input: null });
  if (rows.length) await app.waitFor("role:option[地址]");
  return { app, rows, by: (id: string) => rows.find((r) => r.id === id)! };
}

test("打开时没有选中的；写完马上切走也不丢字", async () => {
  const { app, by } = await shown();
  expect(app.shows("挑一条来改")).toBe(true);
  await app.press("role:option[地址]");
  await app.type("id:body", "黄浦区");
  await app.press("role:option[签名]");
  await app.wait(50);
  expect(by("1").body).toBe("上海市黄浦区");
  expect(by("2").body).toBe("祝好");
  await app.type("id:body", "！");
  await app.wait(700);
  expect(by("2").body).toBe("祝好！");
});

test("缩写重了不存，别的照存；切回来写的还在", async () => {
  const { app, by } = await shown();
  await app.press("role:option[签名]");
  await app.type("id:keyword", ";dz");
  await app.type("id:body", "，李");
  await app.wait(700);
  expect([by("2").keyword, by("2").body]).toEqual(["", "祝好，李"]);
  expect(app.shows("“地址”已经用了这个缩写，缩写没有存")).toBe(true);
  await app.press("role:option[地址]");
  await app.press("role:option[签名]");
  expect(app.shows("“地址”已经用了这个缩写，缩写没有存")).toBe(true);
});

test("新建：什么都没写就不留下；写了名字用第一行。删掉能撤销", async () => {
  const { app, rows, by } = await shown();
  await app.press("role:button[新建]");
  await app.press("role:option[地址]");
  await app.wait(700);
  expect(rows.length).toBe(3);
  await app.press("role:button[新建]");
  await app.type("id:body", "第一行\n第二行");
  await app.wait(700);
  expect([rows.length, rows[3]!.name]).toEqual([4, "第一行"]);
  await app.press("role:option[地址]");
  await app.press("role:button[删除]");
  await app.waitFor("text:撤销");
  expect(by("1").deleted === null).toBe(false);
  await app.press("role:button[撤销]");
  expect([by("1").deleted, by("1").keyword]).toEqual([null, ";dz"]);
});

test("打字习惯：拿用户自己的片段演；正写着的不丢", async () => {
  const { app, by } = await shown();
  const saved = () => app.host.calls().filter((one) => one.name === "settings.set").map((one) => one.data);
  await app.press("role:option[签名]");
  await app.type("id:body", "！");
  await app.host.send("configure", null as never);
  await app.waitFor("role:radio[打完马上]");
  expect(by("2").body).toBe("祝好！");
  expect(app.count("text:;dz")).toBeGreaterThan(2);
  await app.press("role:radio[按空格后，去掉空格]");
  expect(saved()).toEqual([{ id: "when", value: "drop" }]);
});

test("导出再导入：格式、置顶、应用、大小写都在；旧文件照样能读", async () => {
  let saved = "";
  const files = { "files.save": async (data: unknown) => ((saved = (data as { text: string }).text), true) };
  const { app } = await shown([row("1", "地址", "**上海**", { keyword: ";dz", tags: "工作", rich: 1, pinned: 1, apps: "a.b\nc.d", cased: 1 }), row("2", "签名", "祝好")], files);
  await app.host.send("run", { command: "export", input: null });
  await app.waitUntil(() => saved !== "");
  const [first, second] = JSON.parse(saved) as Record<string, unknown>[];
  expect(first).toEqual({ name: "地址", text: "**上海**", keyword: ";dz", tags: ["工作"], rich: true, pinned: true, apps: ["a.b", "c.d"], cased: true });
  expect(second).toEqual({ name: "签名", text: "祝好" });

  const old = '[{"name":"旧文件","text":"旧的","keyword":"@@"}]';
  const again = await shown([], { "files.open": { name: "a.json", text: JSON.stringify([...JSON.parse(saved), ...JSON.parse(old)]), inside: [] } });
  await again.app.press("role:button[导入]");
  await again.app.waitFor("text:a.json 里有 3 条新的");
  await again.app.press("role:status >> role:button[导入]");
  await again.app.waitUntil(() => again.rows.length === 3);
  expect(again.rows.map((r) => [r.name, r.rich, r.pinned, r.apps, r.cased, r.keyword])).toEqual([["地址", 1, 1, "a.b\nc.d", 1, ";dz"], ["签名", 0, 0, "", 0, ""], ["旧文件", 0, 0, "", 0, "@@"]]);
});

test("选几条一起加标签、置顶、删除；回车插入正选着的那条", async () => {
  const did: unknown[] = [];
  const { app, by } = await shown(undefined, { "text.insert": async (data: unknown) => (did.push(data), { copied: false }) });
  await app.press("role:option[签名]");
  await app.keyboard.press("enter");
  await app.waitUntil(() => did.length > 0);
  expect((did[0] as { text: string }).text).toBe("祝好");
  await app.keyboard.down("mod");
  await app.press("role:option[地址]");
  await app.keyboard.up("mod");
  expect(app.shows("选了 2 条")).toBe(true);
  await app.type("id:tag-all", "常用");
  await app.press("role:button[加上]");
  await app.press("role:button[置顶]");
  expect(["1", "2"].map((id) => [by(id).tags, by(id).pinned])).toEqual([["常用", 1], ["常用", 1]]);
  await app.press("role:button[删除 2 条]");
  await app.waitFor("text:撤销");
  expect([by("1").deleted === null, by("2").deleted === null]).toEqual([false, false]);
  await app.press("role:button[撤销]");
  await app.waitUntil(() => by("1").deleted === null && by("2").deleted === null);
});

test("暂停：缩写照样交上去，只说停了；试打框里能看它展开", async () => {
  const { app } = await shown();
  const rules = () => app.host.calls().filter((one) => one.name === "text.triggers").at(-1)!.data as { triggers: unknown[]; paused: boolean; undo: boolean };
  expect([rules().triggers.length, rules().paused, rules().undo]).toEqual([1, false, true]);
  await app.press("role:button[暂停展开]");
  expect([rules().triggers.length, rules().paused]).toEqual([1, true]);
  await app.press("role:button[继续展开]");
  expect(rules().paused).toBe(false);
  // 重启后还停着
  const { app: next } = await shown(undefined, {}, { paused: "-1" });
  expect((next.host.calls().filter((one) => one.name === "text.triggers").at(-1)!.data as { paused: boolean }).paused).toBe(true);
  await app.press("role:option[地址]");
  await app.type("id:try", "寄到;dz");
  expect(app.value("id:try")).toBe("寄到上海市");
});

test("一条片段都没有：放几条、当场试一次；可以跳过，只来一次", async () => {
  const { app, rows } = await shown([]);
  await app.waitFor("role:header[打几个字，换成一整段]");
  await app.type("label:你的邮箱", "me@example.com");
  await app.press("role:button[放进片段库]");
  expect(rows.map((r) => [r.keyword, r.body])).toEqual([[";rq", "{date}"], [";yx", "me@example.com"]]);
  await app.type("id:try", ";yx");
  expect(app.value("id:try")).toBe("me@example.com");
  await app.press("role:button[跳过]");
  expect(app.count("role:header[打几个字，换成一整段]")).toBe(0);
});

test("选应用时切到别的片段：选好的记在原来那条上", async () => {
  let values: Record<string, unknown> = {};
  const { app, by } = await shown(undefined, {
    "settings.set": ({ id, value }: { id: string; value: unknown }) => void (values = { ...values, [id]: value }),
  });
  const push = () => app.host.send("settings", values as never);
  const expand = async () => {
    await app.press("label:在哪都展开");
    await push();
  };
  /** 系统窗口里选好了：加在打开它的那一项上。 */
  const chosen = async (slot: string, id: string) => {
    values = { ...values, [slot]: [...((values[slot] as string[]) ?? []), id] };
    await push();
    await app.wait(700);
  };
  await app.press("role:option[签名]");
  await app.type("id:keyword", ";qm");
  await app.press("role:option[地址]");
  await expand();
  await app.press("role:option[签名]");
  await chosen("editing", "a.mail");
  expect([by("1").apps, by("2").apps]).toEqual(["a.mail", ""]);
  // 那条也展开了这一格，还是各记各的
  await expand();
  await chosen("editing", "b.notes");
  await chosen("editing-2", "c.web");
  expect([by("1").apps, by("2").apps]).toEqual(["a.mail\nb.notes", "c.web"]);
});
