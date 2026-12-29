import { expect, open, test } from "nsh/test";
import { continues } from "./history";

type Row = Record<string, string | number>;
/** 假的数据库和翻译：译文是原文加上目标语言，`慢` 开头的要等很久。 */
async function shown(options: Record<string, unknown> | null = null) {
  const rows: Row[] = [];
  const asked: string[] = [];
  const run = (steps: { sql: string; params?: (string | number)[] }[]) => steps.map(({ sql, params: p = [] }) => {
    if (sql.startsWith("SELECT value FROM saved")) return options ? [{ value: JSON.stringify(options) }] : [];
    if (sql.startsWith("SELECT id, starred")) return rows.filter((r) => r.text === p[0] && r.target === p[1]);
    if (sql.startsWith("INSERT OR REPLACE INTO history")) {
      const next = Object.fromEntries(["id", "text", "made", "source", "target", "engine", "at", "starred"].map((key, i) => [key, p[i]!]));
      const at = rows.findIndex((r) => r.id === p[0]);
      at < 0 ? rows.unshift(next) : (rows[at] = next);
    } else if (sql.startsWith("UPDATE history")) rows.find((r) => r.id === p[0])!.starred = p[1]!;
    else if (sql === "DELETE FROM history WHERE starred = 0") rows.splice(0, rows.length, ...rows.filter((r) => r.starred));
    else if (sql.startsWith("SELECT id, text")) return rows.filter((r) => !sql.includes("starred = 1") || r.starred).map((r) => ({ ...r }));
    return [];
  });
  const nothing = Object.fromEntries(["tool.ready", "tool.problem", "ui.set", "ui.toast", "ui.window", "clipboard.write"].map((name) => [name, null]));
  const translated = async ({ input }: { input: string }) => {
    const { text, to } = JSON.parse(input) as { text: string; to: string };
    asked.push(text);
    if (text.startsWith("慢")) await new Promise((done) => setTimeout(done, 900));
    if (text.startsWith("坏")) return { code: 1, out: "", err: "先下载语言包" };
    return { code: 0, out: JSON.stringify({ from: "zh-Hans", to: to || "en", text: `${text} [${to || "en"}]` }), err: "" };
  };
  const app = await open("./App.tsx", {
    platform: "macos", locale: "zh-CN", width: 1140, height: 700,
    host: { handlers: { ...nothing, "settings.all": {}, "db.run": async (steps: unknown) => run(steps as never), "program.run": async (data: unknown) => translated(data as never) } },
  });
  await app.host.send("run", { command: "desk", input: null });
  await app.waitFor("id:text");
  return { app, rows, asked };
}

test("接着写算同一段，换一段就不算", () => {
  expect([continues("今天", "今天天气很好"), continues("hello world", "say hello world"), continues("你好", "你们"), continues("明天见", "好的收到")]).toEqual([true, true, false, false]);
});

test("停下来才翻，旧结果不盖新的；边写边翻只记一条", async () => {
  const { app, rows, asked } = await shown();
  await app.type("id:text", "慢慢来");
  await app.wait(500);
  await app.type("id:text", "，不急");
  await app.waitFor("text:慢慢来，不急 [en]", { timeout: 4000 });
  await app.wait(1200);
  expect(app.shows("慢慢来，不急 [en]")).toBe(true);
  expect(asked).toEqual(["慢慢来", "慢慢来，不急"]);
  await app.type("id:text", "。好");
  await app.wait(2000);
  expect(rows.map((r) => r.text)).toEqual(["慢慢来，不急。好"]);
});

test("换方向；从历史打开不再翻一次；收藏的清空后还在", async () => {
  const { app, rows, asked } = await shown();
  await app.type("id:text", "早上好");
  await app.wait(700);
  await app.press("role:button[换方向]");
  await app.wait(700);
  expect(rows.map((r) => [r.text, r.target])).toEqual([["早上好 [en]", "zh-Hans"], ["早上好", "en"]]);
  await app.press("role:option[早上好]");
  await app.wait(700);
  expect(asked).toEqual(["早上好", "早上好 [en]"]);
  await app.press("role:button[清空历史]");
  rows[1]!.starred = 1;
  await app.press("role:button[清空]");
  expect(rows.map((r) => r.text)).toEqual(["早上好"]);
});

test("出错照原话写；关掉记录就不记", async () => {
  const { app, rows } = await shown({ history: false });
  await app.type("id:text", "坏了");
  await app.waitFor("text:先下载语言包");
  await app.press("role:button[另起一页]");
  await app.type("id:text", "好了");
  await app.waitFor("text:好了 [en]");
  await app.wait(200);
  expect(rows).toEqual([]);
});
