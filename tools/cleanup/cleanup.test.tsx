import { expect, open, test } from "nsh/test";
import { ago, type Found, groups, sideOf, sum } from "./data";
import { changes, idOf, type Past, pastOf, thin } from "./growth";

const one = (id: string, kind: Found["kind"], level: Found["level"], size: number | undefined, more: Partial<Found> = {}): Found => ({ id, kind, level, name: id, what: "", how: "", paths: [`/x/${id}`], size, ...more });
const ALL = [one("甲", "cache", "free", 10), one("乙", "cache", "judge", 30), one("丙", "other", "judge", 900), one("丁", "vm", "judge", 200), one("戊", "system", "keep", undefined, { why: "看不到" })];
test("分段：量完按大小，没认出来的总在最后；没量完先后不动；量不到的不进来", () => {
  const kinds = (done: boolean, more = {}) => groups(ALL, { text: "", done, ...more }).map((g) => [g.kind, g.items.map((i) => i.id).join("")]);
  expect(kinds(true)).toEqual([["vm", "丁"], ["cache", "乙甲"], ["other", "丙"]]);
  expect(kinds(false)).toEqual([["cache", "乙甲"], ["vm", "丁"], ["other", "丙"]]);
  expect(kinds(true, { side: "unknown" })).toEqual([["other", "丙"]]);
  expect(kinds(true, { side: "judge", text: "/X/乙" })).toEqual([["cache", "乙"]]);
  expect([sideOf(ALL[2]!), sideOf(ALL[0]!), sum(ALL)]).toEqual(["unknown", "free", 1140]);
  const now = Date.now();
  expect([ago(now, now), ago(now - 90 * 86_400_000, now)]).toEqual(["今天动过", "3 个月没动过"]);
});

const rule = (id: string, name: string, size: number, more = {}) => ({ id, name, what: "会重建", look: false, ask: false, missed: 0, size, ...more });
const RULES = [rule("npm", "npm 下载的包", 3e9), rule("chrome", "Chrome 的缓存", 1e9, { busy: "Chrome" }), rule("spotify", "Spotify 的缓存", 2e9, { ask: true }), rule("backup", "手机备份", 9e9, { look: true })];
const FOUND = [one("npm", "pkg", "free", 3e9, { own: 3e9, shut: 0, name: "npm 下载的包", clean: "npm" }), one("docker", "vm", "judge", 40e9, { own: 40e9, shut: 0, name: "Docker 的镜像", command: "docker system df", how: "先看再清" }), one("mail", "app", "keep", undefined, { name: "邮件", why: "看不到" })];
/** 假消息要等手上这一步完了才送得到，所以分几次等。 */
const settle = async (app: { wait: (ms: number) => Promise<void> }) => { await app.wait(50); await app.wait(250); await app.wait(50); };
/** 假的程序：什么也不真的量，更不会清。 */
async function start(input: object | null = null, hold = false, kept: object | null = null) {
  const wrote: any[] = [];
  const [ran, started, stopped]: [string[][], string[], number[]] = [[], [], []];
  const line = (id: number, message: unknown) => it.host.send("program.line", { id, line: JSON.stringify(message) } as never).catch(() => {});
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.toast": null, "settings.all": {}, "commands.hotkeyList": [],
    "program.run": async ({ args }: any) => (ran.push(args), { code: 0, out: JSON.stringify(args[0] === "clean" ? { freed: 3e9, done: 1, skipped: [] } : true), err: "" }),
    "program.start": async ({ args }: any) => {
      const id = started.push(args[0]);
      const all = args[0] === "look" ? RULES.map((r) => ({ rule: r })) : [{ disk: { total: 1e12, free: 1e11 } }, { count: 3, edition: "e", whole: true }, ...FOUND.flatMap((item) => [{ item }, { step: true }])];
      // 一起送的几条先后不定，都到了再送“说完了”
      setTimeout(() => Promise.all(all.map((message) => line(id, message))).then(() => { if (!hold) void line(id, { done: true }); }), 5);
      return id;
    },
    "program.stop": async ({ id }: any) => void stopped.push(id),
    "db.run": async (steps: any[]) => steps.map(({ sql, params }) => (sql.startsWith("INSERT") ? (wrote.push(JSON.parse(params[1])), []) : sql.startsWith("SELECT") && kept ? [{ value: JSON.stringify(kept) }] : [])),
  };
  const it = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 940, height: 680, host: { handlers } } as never);
  await it.wait(50);
  await it.host.send("run", { command: "desk", input } as never);
  await settle(it);
  return { app: it, ran, started, stopped, wrote };
}
test("只清缓存的人，不去翻系统数据；正在用的、麻烦的不勾；点头才移", async () => {
  const { app, ran, started } = await start();
  await app.waitFor("能腾出 3 GB");
  expect([started, ran]).toEqual([["look"], []]);
  app.onDialog(() => null);
  await app.press("label:移到废纸篓");
  await app.wait(50);
  expect([app.dialogs().length, ran]).toEqual([1, []]);
  app.onDialog(() => "移到废纸篓");
  await app.press("label:移到废纸篓");
  await app.waitFor("3 GB 进了废纸篓，清空以后腾出空间");
  expect(ran).toEqual([["clean", "npm"]]);
});
test("系统数据：只看不动，能清的带去清理页只勾它；看过的不重来", async () => {
  const { app, ran, started } = await start({ id: "data" });
  await app.waitFor("拆出来 43 GB，3 GB 可以放心清");
  await app.waitFor("邮件");
  await app.press("role:button[Docker 的镜像 40 GB]");
  await app.waitFor("docker system df");
  await app.press("role:button[npm 下载的包 3 GB]");
  await app.press("label:去清理");
  await settle(app);
  await app.waitFor("只勾了“npm 下载的包”");
  await app.press("role:radio[系统数据里有什么]");
  await app.wait(250);
  expect([started, ran]).toEqual([["unpack", "look"], []]);
});
test("能停下，量到的留着；关了窗口就不量了", async () => {
  const { app, stopped } = await start({ id: "data" }, true);
  await app.waitFor("看了 3 处，一共 3 处");
  await app.press("label:停下");
  await app.wait(50);
  expect([stopped, app.shows("Docker 的镜像")]).toEqual([[1], true]);
  await app.press("label:重新量");
  await settle(app);
  await app.window("desk-desk").pressClose();
  await app.wait(50);
  expect(stopped).toEqual([1, 2]);
});

const DAY = 86_400_000;
const past = (days: number, sizes: Past["sizes"], more: Partial<Past> = {}): Past => ({ at: 1000 * DAY - days * DAY, edition: "e", access: true, sizes, blind: [], ...more });
test("什么变大了：没量到、权限不同、看到的地方不同的都不比，也不算变小", () => {
  const now = [one("甲", "vm", "judge", 1, { own: 9e9 }), one("乙", "app", "judge", 1, { own: 5e9 }), one("丙", "app", "judge", 1, { own: 4e9, shut: 2 }), one("丁", "app", "judge", 1, { own: 1e9 }), one("戊", "app", "keep", undefined), one("at./x/新来的", "other", "judge", 1, { own: 2e9 }), one("rest", "app", "judge", 1, { own: 8e9 }), one("volume.VM", "system", "keep", 1, { own: 3e9 })];
  const base = past(1, { 甲: [2e9, 0], 丙: [9e9, 1], 丁: [6e9, 0], 戊: [7e9, 0] }, { blind: ["乙"] });
  const said = (from: Past, access = true) => { const all = changes(now, from, access, "盐"); return [all.grown.map((c) => `${c.item.name}+${c.by / 1e9}`), all.shrunk.map((c) => `${c.item.name}${c.by / 1e9}`), all.unsure, all.same]; };
  expect(said(base)).toEqual([["甲+7", "at./x/新来的+2"], ["丁-5"], 3, 0]);
  expect(said(base, false)[0]).toEqual(["甲+7"]);
  expect(said({ ...base, blind: ["乙", idOf("at./x/新来的", "盐")] })[2]).toBe(4);
});
test("记录：路径打乱了再记，有上限，一周前、一个月前取最近的，单子换了不比", () => {
  expect(idOf("docker", "盐")).toBe("docker");
  expect([idOf("at./Users/x/秘密", "盐").includes("秘密"), idOf("at./a", "盐") === idOf("at./a", "盐"), idOf("at./a", "盐") === idOf("at./a", "别的盐"), idOf("at./a", "盐") === idOf("at./b", "盐")]).toEqual([false, true, false, false]);
  const now = 1000 * DAY;
  const many = Array.from({ length: 900 }, (_, i) => past(i / 6, {}));
  const kept = thin(many, now);
  expect([kept.length <= 26, kept[0]!.at, thin(kept, now).length]).toEqual([true, now, kept.length]);
  const days = (since: "last" | "week" | "month", all = kept) => { const found = pastOf(all, since, now, "e"); return found && Math.round((now - found.at) / DAY); };
  expect([days("last"), days("week"), Math.abs(days("month")! - 30) <= 4]).toEqual([0, 7, true]);
  expect([days("week", [past(2, {}), past(40, {})]), days("last", [past(1, {}, { edition: "旧的" })])]).toEqual([undefined, undefined]);
});
test("第一次说清没有可比的，量完记一笔，没量完不记；第二次变大最多的在前，点了去看它", async () => {
  const first = await start({ id: "grown" });
  await first.app.waitFor("第一次量，还没有可以比的");
  expect([first.wrote.length, first.wrote[0].all[0].sizes, first.wrote[0].all[0].blind]).toEqual([1, { npm: [3e9, 0], docker: [40e9, 0] }, ["mail"]]);
  const half = await start({ id: "grown" }, true);
  await half.app.press("label:停下");
  await settle(half.app);
  await half.app.waitFor("没有量完，这次没有记");
  expect(half.wrote).toEqual([]);
  const { app, wrote } = await start({ id: "grown" }, false, { salt: "盐", all: [{ at: Date.now() - DAY, edition: "e", access: true, sizes: { npm: [2.9e9, 0], docker: [28e9, 0] }, blind: [] }] });
  await app.waitFor("12 GB 多在“Docker 的镜像”");
  expect(wrote[0].all.length).toBe(2);
  await app.press("label:一周前");
  await app.waitFor("还没有一周前的记录");
  await app.press("label:上次");
  await app.press("role:button[Docker 的镜像 +12 GB]");
  await app.waitFor("docker system df");
});
