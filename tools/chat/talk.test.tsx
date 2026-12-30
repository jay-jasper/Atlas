import { expect, open, test } from "nsh/test";

type Asked = { id: string; link: string | null; session: string; keep: boolean; turns: { role: string; text: string; images: string[] }[] };
/** 回答是排版好的文字，测试里看不到，查存下来的。假的数据库和 AI：甲家先说两段再答完，问到“坏”就到上限；乙家什么都答。 */
async function shown() {
  const asked: Asked[] = [];
  const tables: Record<string, Record<string, unknown>[]> = { chats: [], turns: [] };
  const run = (steps: { sql: string; params?: unknown[] }[]) => steps.map(({ sql, params = [] }) => {
    const insert = /^INSERT OR REPLACE INTO (chats|turns) \(([^)]+)\)/.exec(sql);
    if (insert) {
      const row = Object.fromEntries(insert[2]!.split(", ").map((key, i) => [key, params[i]]));
      tables[insert[1]!] = [...tables[insert[1]!]!.filter((one) => one.id !== row.id), row];
    }
    if (sql.startsWith("DELETE FROM turns WHERE id")) tables.turns = tables.turns!.filter((one) => one.id !== params[0]);
    if (sql.startsWith("SELECT * FROM chats")) return tables.chats!;
    return [];
  });
  const nothing = Object.fromEntries(["tool.ready", "tool.problem", "ui.set", "ui.query", "ui.toast", "ui.window", "ai.stop", "clipboard.write"].map((name) => [name, null]));
  const app = await open("./App.tsx", {
    platform: "macos", locale: "zh-CN", width: 800, height: 520,
    host: { handlers: {
      ...nothing, "settings.all": {}, "db.run": async (steps: unknown) => run(steps as never),
      "program.run": async (data: unknown) => ({ code: 0, out: JSON.stringify((data as { args: string[] }).args.slice(1).map((file) => file.replace("/图/", "/工具/images/"))), err: "" }),
      "ai.now": { id: "a", name: "甲家", kind: "openai", fast: "", good: "", fixed: false }, "ai.links": [{ id: "a", name: "甲家", kind: "openai" }, { id: "b", name: "乙家", kind: "openai" }],
      "ai.ask": async (data: unknown) => {
        const one = data as Asked;
        asked.push(one);
        if (one.link !== "b" && one.turns.at(-1)!.text.includes("坏")) throw new Error("ai:limit:甲家的用量到上限了");
        for (const text of ["答", "好了"]) void app.host.send("ai.add", { id: one.id, text });
        await new Promise((done) => setTimeout(done, 60));
        return { text: "答好了", cut: false, session: `会话${asked.length}`, link: one.link ?? "a" };
      },
    } },
  });
  return { app, asked, tables };
}
const run = (command: string, input: unknown) => ({ command, input }) as never;

test("搜索框里按 Tab 问的直接发出去；接着聊用同一家、同一次会话", async () => {
  const { app, asked, tables } = await shown();
  await app.host.send("run", run("chat", { text: "一加一", args: { send: "yes" } }));
  await app.wait(400);
  expect(asked.map((one) => [one.link, one.session, one.keep, one.turns.map((t) => t.text)])).toEqual([[null, "", true, ["一加一"]]]);
  await app.host.send("query", { text: "再加一" } as never);
  await app.host.send("key", { key: "enter" } as never);
  await app.wait(400);
  expect(asked.slice(1).map((one) => [one.link, one.session, one.turns.length])).toEqual([["a", "会话1", 3]]);
  expect(tables.turns!.map((t) => t.text)).toEqual(["一加一", "答好了", "再加一", "答好了"]);
});

test("别处带来的文字不自己发；到上限不自己换，点了才换，换了就从头带上", async () => {
  const { app, asked, tables } = await shown();
  await app.host.send("run", run("chat", { text: "坏问题", files: ["/图/a.png"] }));
  await app.wait(200);
  expect(asked).toEqual([]);
  await app.host.send("key", { key: "enter" } as never);
  await app.waitFor("text:甲家的用量到上限了");
  await app.wait(200);
  expect(asked.map((one) => [one.link, one.turns[0]!.images])).toEqual([[null, ["/工具/images/a.png"]]]);
  await app.press("role:button[用 乙家 再试]");
  await app.wait(400);
  expect(asked.slice(1).map((one) => [one.link, one.session])).toEqual([["b", ""]]);
  expect(tables.chats!.map((c) => [c.link, c.name])).toEqual([["b", "乙家"]]);
  expect(tables.turns!.map((t) => t.failed)).toEqual([null, null]);
});
