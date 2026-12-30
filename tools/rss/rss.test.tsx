import { expect, open, test } from "nsh/test";

const ENTRY = { feed: "f", id: "1", title: "标题", link: "https://a.b", body: "正文", full: "全文", at: 1, read: 1, star: 0, source: "甲" };
/** 假的数据库只管总结那张表；AI 头一次到上限，再问就答。 */
async function read(gists: string[] = []) {
  const asked: any[] = [];
  const run = (steps: { sql: string; params?: any[] }[]) => steps.map(({ sql, params = [] }) => {
    if (sql.startsWith("INSERT OR REPLACE INTO gists")) gists.push(params[2]);
    if (sql.startsWith("SELECT text FROM gists")) return gists.slice(-1).map((text) => ({ text }));
    return sql.startsWith("SELECT e.*") ? [ENTRY] : [];
  });
  let list: { title: string; id: string }[] = [];
  const nothing = Object.fromEntries(["tool.ready", "tool.problem", "ui.query", "ui.toast", "ui.window", "ai.stop", "clipboard.write"].map((name) => [name, null]));
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 800, height: 520, host: { handlers: {
    ...nothing, "settings.all": {}, "ui.set": async (data: any) => void (data?.actions && (list = data.actions)), "db.run": async (steps: unknown) => run(steps as never),
    "program.run": { code: 0, out: "{}", err: "" }, "ai.now": { id: "a", name: "甲家", kind: "openai" }, "ai.links": [{ id: "a", name: "甲家", kind: "openai" }],
    "ai.ask": async (data: any) => {
      asked.push(data);
      if (asked.length === 1) throw new Error("ai:limit:甲家的用量到上限了");
      return { text: "要点", cut: false, link: "a" };
    },
  } } } as never);
  await app.host.send("run", { command: "read", input: { id: JSON.stringify(["f", "1"]) } } as never);
  await app.wait(300);
  return { app, asked, gists, titles: () => list.map((one) => one.title) };
}

test("让 AI 总结：只发这一篇，没成能再试，做好的存着不用再问", async () => {
  const { app, asked, gists, titles } = await read();
  expect([asked.length, titles().includes("让 AI 总结")]).toEqual([0, true]);
  await app.host.send("act", { title: "让 AI 总结" } as never);
  await app.wait(200);
  expect(app.shows("text:甲家的用量到上限了")).toBe(true);
  await app.press("role:button[再试]");
  await app.wait(200);
  expect([asked.map((one) => one.turns.map((turn: any) => turn.text)), gists]).toEqual([[["标题\n\n全文"], ["标题\n\n全文"]], ["要点"]]);
  expect(titles().includes("重新总结")).toBe(true);

  const again = await read(["以前的"]);
  expect([again.asked.length, again.titles().includes("重新总结")]).toEqual([0, true]);
});
