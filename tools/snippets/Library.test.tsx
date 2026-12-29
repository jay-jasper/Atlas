import { expect, open, test } from "nsh/test";

type Row = Record<string, string | number | null>;
const row = (id: string, name: string, body: string, more: Row = {}): Row => ({ id, name, body, rich: 0, keyword: "", tags: "", pinned: 0, updated: 100 - Number(id), used: 0, deleted: null, ...more });

/** 假的数据库：只认得片段库用到的几句。 */
async function shown() {
  const rows = [row("1", "地址", "上海市", { keyword: ";dz" }), row("2", "签名", "祝好"), row("3", "旧的", "不要了", { deleted: Date.now() })];
  const run = (steps: { sql: string; params?: (string | number | null)[] }[]) => steps.map(({ sql, params: p = [] }) => {
    const found = rows.find((r) => r.id === p[0]);
    if (sql.startsWith("INSERT INTO snippets")) {
      const next = { name: p[1]!, body: p[2]!, rich: Number(p[3]), keyword: p[4]!, tags: p[5]!, updated: p[6]! };
      found ? Object.assign(found, next) : rows.push(row(String(p[0]), "", "", next));
    } else if (sql.startsWith("UPDATE") && sql.includes("deleted = ?2")) Object.assign(found!, { deleted: p[1] });
    else if (sql.startsWith("UPDATE") && sql.includes("deleted = NULL")) Object.assign(found!, { deleted: null, keyword: p[1] });
    else if (sql.startsWith("SELECT id, name")) return rows.map((r) => ({ ...r }));
    return [];
  });
  const nothing = Object.fromEntries(["tool.ready", "tool.problem", "tool.alive", "ui.set", "ui.toast", "ui.window", "sync.follow", "sync.put", "text.watch", "text.triggers", "triggers.set"].map((name) => [name, null]));
  const app = await open("./App.tsx", {
    platform: "macos", locale: "zh-CN", width: 1120, height: 720,
    host: { handlers: { ...nothing, "settings.all": {}, "settings.set": null, "settings.apps": [], "commands.hotkeyList": [], "db.run": async (steps: unknown) => run(steps as never) } },
  });
  await app.host.send("run", { command: "library", input: null });
  await app.waitFor("role:option[地址]");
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
