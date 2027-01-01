import { expect, open, test } from "nsh/test";
import { feedsIn } from "./opml";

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
    "ai.now": { id: "a", name: "甲家", kind: "openai" }, "ai.links": [{ id: "a", name: "甲家", kind: "openai" }],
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

test("认得别的阅读器导出的清单", () => {
  const text = `<?xml version="1.0"?><opml version="2.0"><body><!-- <outline xmlUrl="https://no"/> --><outline text="夹"><outline type="rss" text='甲 &amp; 乙' xmlUrl="https://a.com/f?x=1&amp;y=2" title=""/>
    <outline title="丙 > &#x4E01;" text="t" xmlUrl='https://b.com'></outline></outline></body></opml>`;
  expect(feedsIn(text)).toEqual([{ url: "https://a.com/f?x=1&y=2", title: "甲 & 乙" }, { url: "https://b.com", title: "丙 > 丁" }]);
  expect(feedsIn("<html></html>")).toBe(null);
});

/** 假的网站：`sites` 按网址给回答，抛错的写成字。 */
async function online(sites: Record<string, any>, feeds: any[] = []) {
  const asked: any[] = [], toasts: any[] = [], sql: any[] = [], opened: any[] = [], done: any[] = [];
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 800, height: 520, host: { handlers: {
    "tool.ready": null, "tool.problem": null, "ui.query": null, "ui.window": null, "ui.progress": null, "settings.all": { every: 30 }, "ui.set": null, "widget.set": null, "job.stop": null, "schedule.set": null, "schedule.done": async () => (done.push(1), null),
    "ui.open": async (data: any) => (opened.push(data.command), null), "ui.toast": async (data: any) => (toasts.push(data), null), "network.add": async (data: any) => (asked.push(data), true),
    "db.run": async (steps: any) => (sql.push(...steps), steps.map((one: any) => (one.sql.startsWith("SELECT * FROM feeds") ? feeds : one.sql.startsWith("SELECT COUNT") ? [{ n: 0 }] : []))),
    "net.page": async (data: any) => {
      asked.push(data);
      const found = sites[data.url];
      const answer = Array.isArray(found) ? found.shift() : found;
      if (answer === undefined || typeof answer === "string") throw new Error(answer ?? "failed:status 404");
      return { url: data.url, etag: "", modified: "", type: "", same: false, ...answer };
    },
  } } } as never);
  await app.wait(300);
  return { app, asked, toasts, sql, opened, done };
}
const FEED = { feed: { title: "甲站", site: "https://a.com", posts: [{ id: "1", title: "一", link: "https://a.com/1", body: "正文", at: 5 }] } };

test("贴网页就找它的源；局域网里的先问用户", async () => {
  const { app, asked, toasts, sql, opened } = await online({ "https://a.com/": { feeds: ["https://a.com/gone.xml"] }, "https://a.com/feed": FEED, "http://192.168.1.5/f": ["denied:near", FEED] });
  await app.host.send("run", { command: "add", input: { text: "a.com" } } as never);
  await app.wait(300);
  expect(asked.map((one) => one.url)).toEqual(["https://a.com/", "https://a.com/gone.xml", "https://a.com/feed"]);
  expect([toasts.at(-1).text, opened]).toEqual(["订阅了“甲站”", ["list"]]);
  expect(sql.find((one) => one.sql.startsWith("INSERT INTO entries")).params.slice(0, 5)).toEqual(["1", "https://a.com/feed", "一", "https://a.com/1", "正文"]);

  await app.host.send("run", { command: "add", input: { text: "feed:http://192.168.1.5/f" } } as never);
  await app.wait(300);
  expect(asked.slice(3).map((one) => one.url)).toEqual(["http://192.168.1.5/f", "http://192.168.1.5/f", "http://192.168.1.5/f"]);
  expect(asked[4].only).toBe("net");

  await app.host.send("run", { command: "add", input: { text: "nothing.com" } } as never);
  await app.wait(300);
  expect([toasts.at(-1), opened.length]).toEqual([{ text: "对方没给，说的是 404", failed: true }, 2]);
});

test("更新：没变的不动，一个失败不影响别的", async () => {
  const feed = (url: string) => ({ url, title: url, site: "", etag: "v1", modified: "", failed: null });
  const { app, asked, sql, done } = await online({ "https://a.com/": FEED, "https://b.com/": { same: true }, "https://c.com/": "failed:timeout" }, ["https://a.com/", "https://b.com/", "https://c.com/"].map(feed));
  expect(asked.length).toBe(0); // 等 Atlas 叫
  await app.host.send("schedule", { id: "refresh" } as never);
  await app.wait(300);
  expect(done.length).toBe(1);
  expect(asked.map((one) => [one.url, one.as, one.etag])).toEqual([["https://a.com/", "feed", "v1"], ["https://b.com/", "feed", "v1"], ["https://c.com/", "feed", "v1"]]);
  const failed = sql.filter((one) => one.sql.includes("failed = ?")).map((one) => one.params);
  expect(failed).toEqual([["等太久了，对方没有回应", "https://c.com/"]]);
  expect(sql.filter((one) => one.sql.startsWith("INSERT INTO entries")).length).toBe(1);
});
