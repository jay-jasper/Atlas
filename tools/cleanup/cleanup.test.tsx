import type { Weighed } from "atlas-sdk";
import { expect, open, test } from "nsh/test";
import { ago, type Found, groups, sideOf, sum } from "./data";
import { changes, idOf, type Past, pastOf, thin } from "./growth";
import { sorter, system } from "./sort";
import { clearable, spots, watched } from "./spots";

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
  expect([ago(now, now), ago(now - 90 * 86_400_000, now)]).toEqual(["今天有更改", "3 个月未更改"]);
});

/** 一个字也不许少，编号不重复，带去清理页的真的有那一项。 */
test("单子：每一项都写全了，带去清理页的真的有", () => {
  const all = spots();
  expect(new Set(all.map((one) => one.id)).size).toBe(all.length);
  expect(all.filter((one) => !one.name || !one.what || !one.how || !one.paths.length).map((one) => one.id)).toEqual([]);
  expect(all.filter((one) => one.clean && !clearable().some((rule) => rule.id === one.clean)).length).toBe(0);
  expect([...clearable(), ...watched()].filter((one) => !one.name || !one.what).length).toBe(0);
});
const GB = 1e9;
const seen = (id: string, size: number, more: Partial<Weighed> = {}): Weighed => ({ id, size, own: size, shut: 0, changed: 1000, paths: [`/x/${id}`], parts: [], ...more });
test("一处处写成一行行：谁的、看不到的为什么、零碎的合成一行", () => {
  const all = sorter(false);
  const app = all.take(seen("at./x/com.sample", GB, { owner: "画图", shut: 2 }))!;
  expect([app.kind, app.level, app.name, app.more]).toEqual(["app", "judge", "“画图”的数据", true]);
  expect([all.take(seen("at./x/a", GB, { owner: "macOS" }))!.level, all.take(seen("at./x/谁", GB))!.kind, all.take(seen("at./x/谁", GB))!.name]).toEqual(["keep", "other", "谁"]);
  expect([all.take(seen("brew", 4e6))!.clean, all.take(seen("brew", 4e6))!.paths]).toEqual(["brew", ["/x/brew"]]);
  // 小的、看不到的、不让看的容器都不单独列
  expect([all.take(seen("xcode", 10)), all.take(seen("at./x/小", 9e6)), all.take(seen("at./x/也小", 8e6)), all.take({ id: "at./x/锁着", lost: 1, shut: 0 }), all.take({ id: "wechat", lost: 1, shut: 1, home: true })]).toEqual([undefined, undefined, undefined, undefined, undefined]);
  expect([all.minor.map((one) => one.id), all.blind]).toEqual([["xcode", "at./x/小", "at./x/也小"], ["at./x/锁着"]]);
  expect([all.take({ id: "mail", lost: 1, shut: 0, home: true })!.why, all.take({ id: "syslogs", lost: 4, shut: 0, home: false })!.why, all.take({ id: "mail", lost: 1, shut: 0, home: true })!.size]).toEqual(["没有“完全磁盘访问权限”，无法查看", "仅系统可以访问", undefined]);
  const rest = all.left()!;
  expect([rest.name, rest.size, rest.parts!.map((part) => part.path)]).toEqual(["2 个较小的文件夹", 17e6, ["/x/小", "/x/也小"]]);
  expect(sorter(true).left()).toBe(undefined);
  const more = system({ volumes: [{ role: "VM", size: 2 * GB }], snapshots: 2 }, false);
  expect(more.map((one) => [one.id, one.size])).toEqual([["volume.VM", 2 * GB], ["snapshots", undefined], ["containers", undefined]]);
  expect(system({}, true)).toEqual([]);
});

const CACHES = [{ id: "npm", size: 3 * GB, missed: 0, first: "/x/npm" }, { id: "chrome", size: GB, missed: 0, busy: "Chrome", first: "/x/c" }, { id: "spotify", size: 2 * GB, missed: 0, first: "/x/s" }];
const FOUND: Weighed[] = [seen("npm", 3 * GB), seen("docker", 40 * GB), { id: "mail", lost: 1, shut: 0, home: true }];
/** 假消息要等手上这一步完了才送得到，所以分几次等。 */
const settle = async (app: { wait: (ms: number) => Promise<void> }) => { await app.wait(50); await app.wait(250); await app.wait(50); };
/** 假的 Atlas：什么也不真的量，更不会清。`hold` 是拆“系统数据”一直量不完。 */
async function start(input: object | null = null, hold = false, kept: object | null = null) {
  const wrote: any[] = [];
  const [ran, started, stopped]: [string[][], string[], string[]] = [[], [], []];
  const held = new Map<string, (why: Error) => void>();
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.toast": null, "settings.all": {}, "commands.hotkeyList": [], "files.space": { all: 1e12, free: 1e11, volumes: [], snapshots: 0 },
    "caches.look": async () => { started.push("look"); return { some: CACHES, steps: 24 }; },
    "caches.clear": async ({ ids }: any) => { ran.push(ids); return { freed: 3 * GB, done: 1, left: [] }; },
    "files.weigh": async ({ job, sweep }: any) => {
      if (!sweep) return { some: [seen("backup", 9 * GB)], steps: 5 };
      started.push("unpack");
      const about = { count: 2, edition: "e", whole: true };
      if (!hold) return { some: FOUND, steps: 2, about };
      // 一直没答，中途说的话也收得到
      for (const say of [about, { some: FOUND, steps: 2 }]) setTimeout(() => void it.host.send("job", { id: job, what: { say } } as never).catch(() => {}), 20);
      return new Promise((_, stop) => held.set(job, stop));
    },
    "job.stop": async ({ id }: any) => { if (held.has(id)) { stopped.push("unpack"); held.get(id)!(new Error("failed:stopped")); held.delete(id); } },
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
  await app.waitFor("可释放 3 GB");
  await app.waitFor("Chrome 正在运行，请先退出");
  await app.waitFor("iPhone 和 iPad 的备份");
  expect([started, ran]).toEqual([["look"], []]);
  app.onDialog(() => null);
  await app.press("label:移到废纸篓");
  await app.wait(50);
  expect([app.dialogs().length, ran]).toEqual([1, []]);
  app.onDialog(() => "移到废纸篓");
  await app.press("label:移到废纸篓");
  await app.waitFor("3 GB 已移到废纸篓，清空后释放空间");
  expect(ran).toEqual([["npm"]]);
});
test("系统数据：只看不动，能清的带去清理页只勾它；看过的不重来", async () => {
  const { app, ran, started } = await start({ id: "data" });
  await app.waitFor("共 43 GB，其中 3 GB 可安全清理");
  await app.waitFor("邮件");
  await app.press("role:button[Docker 的镜像和数据 40 GB]");
  await app.waitFor("docker system df");
  await app.press("role:button[npm 下载的包 3 GB]");
  await app.press("label:前往清理");
  await settle(app);
  await app.waitFor("仅选择了“npm 下载的包”");
  await app.press("role:radio[系统数据的内容]");
  await app.wait(250);
  expect([started, ran]).toEqual([["unpack", "look"], []]);
});
test("能停下，量到的留着；关了窗口就不量了", async () => {
  const { app, stopped } = await start({ id: "data" }, true);
  await app.waitFor("已检查 3 处，共 3 处");
  await app.press("label:停止");
  await app.wait(50);
  expect([stopped, app.shows("Docker 的镜像和数据")]).toEqual([["unpack"], true]);
  await app.press("label:重新计算");
  await settle(app);
  await app.window("desk-desk").pressClose();
  await app.wait(50);
  expect(stopped).toEqual(["unpack", "unpack"]);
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
  await first.app.waitFor("首次计算，暂无可比较的记录");
  expect([first.wrote.length, first.wrote[0].all[0].sizes, first.wrote[0].all[0].blind]).toEqual([1, { npm: [3e9, 0], docker: [40e9, 0] }, ["mail"]]);
  const half = await start({ id: "grown" }, true);
  await half.app.press("label:停止");
  await settle(half.app);
  await half.app.waitFor("未全部计算，本次未记录");
  expect(half.wrote).toEqual([]);
  const { app, wrote } = await start({ id: "grown" }, false, { salt: "盐", all: [{ at: Date.now() - DAY, edition: "e", access: true, sizes: { npm: [2.9e9, 0], docker: [28e9, 0] }, blind: [] }] });
  await app.waitFor("“Docker 的镜像和数据”增加了 12 GB");
  expect(wrote[0].all.length).toBe(2);
  await app.press("label:一周前");
  await app.waitFor("还没有一周前的记录");
  await app.press("label:上次");
  await app.press("role:button[Docker 的镜像和数据 +12 GB]");
  await app.waitFor("docker system df");
});
