import { expect, open, test } from "nsh/test";

const PLACE = "/Volumes/Demo";
const inside = { place: PLACE, image: "/下载/Demo.dmg", apps: [`${PLACE}/Demo.app`], link: true, already: true, hidden: false };
const DONE = { path: "/Applications/Demo.app", id: "com.example.demo", name: "Demo", version: "2.0", by: "Demo Inc.", old: "1.0" };
/** 全是假的：不装、不推出、不通知。`mount` 是点名要装时里面有什么，`refuse` 是装不成的代号。 */
async function start(settings: Record<string, unknown> = {}, { refuse = "", mount = inside as object } = {}) {
  const did: [string, any][] = [];
  const note = (name: string, run: (data: any) => unknown = () => true) => ({ [name]: async (data: any) => { did.push([name, data]); return run(data); } });
  const handlers = {
    "tool.ready": null, "ui.key": null, "ui.set": null, "ui.progress": null, "tool.problem": null, "settings.all": settings, "db.run": (steps: unknown[]) => steps.map(() => []),
    ...note("apps.onImage", () => null), ...note("apps.install", () => { if (refuse) throw new Error(refuse); return DONE; }), ...note("apps.eject"), ...note("apps.open"), ...note("apps.mount", () => null),
    ...note("activity.set"), ...note("notify.show"), ...note("ui.toast"), ...note("job.stop"),
  };
  const app: any = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 680, height: 460, host: { handlers } } as never);
  await app.wait(80);
  const of = (name: string) => did.filter((one) => one[0] === name).map((one) => one[1]);
  const names = () => did.map((one) => one[0]);
  const job = async (name: string, say: object) => { await app.host.send("job", { id: of(name).at(-1).job, what: { say } }); await app.wait(80); };
  return {
    app, of, names,
    opened: (image: object) => job("apps.onImage", image),
    async byHand() {
      await app.host.send("run", { command: "install", input: { files: ["/下载/Demo.dmg"] } });
      await app.wait(50);
      await job("apps.mount", mount);
    },
  };
}

test("双击打开的：装好、推出、告诉用户，记下来", async () => {
  const { app, of, names, opened } = await start();
  await opened(inside);
  expect(names()).toEqual(["apps.onImage", "activity.set", "apps.install", "apps.eject", "activity.set", "notify.show"]);
  expect([of("apps.install")[0].from, of("apps.eject")[0]]).toEqual([`${PLACE}/Demo.app`, { place: PLACE, trash: false }]);
  expect(of("notify.show")[0]).toEqual({ id: "install", title: "Demo 更新到 2.0 了", body: "开发者：Demo Inc.", command: "list" });
  await app.host.send("run", { command: "list", input: null });
  await app.wait(50);
  expect(app.shows("role:option[Demo]")).toBe(true);
});
test("只管最常见的样子：没有“应用程序”替身、好几个应用、别的程序自己在用的，都不动也不出声", async () => {
  const { names, opened } = await start();
  for (const odd of [{ link: false }, { apps: [] }, { apps: ["/a.app", "/b.app"] }, { hidden: true }]) await opened({ ...inside, ...odd });
  expect(names()).toEqual(["apps.onImage"]);
});
test("没装成就让它开着，说清楚为什么", async () => {
  for (const [code, said] of [["failed:unsigned", "没有装：它没有签名，看不出是谁做的。来源可靠的话，你可以自己从安装包里拖进去"], ["failed:running Demo", "Demo 正开着。退出它，再打开一次安装包"], ["denied:appManagement", "系统没让 Atlas 换掉旧的。到“系统设置 › 隐私与安全性 › App 管理”里允许 Atlas，再试一次"]] as const) {
    const { of, names, opened } = await start({ bin: true, open: true }, { refuse: code });
    await opened(inside);
    expect([of("notify.show")[0].title, of("notify.show")[0].body]).toEqual(["安装包要你看一下", said]);
    expect(names().includes("apps.eject") || names().includes("apps.open")).toBe(false);
  }
});
test("按设置扔掉安装包、装完就打开；关掉就不听", async () => {
  const { app, of, opened } = await start({ bin: true, open: true });
  await opened(inside);
  expect([of("apps.eject")[0].trash, of("apps.open")]).toEqual([true, [{ id: DONE.path }]]);
  await app.host.send("settings", { auto: false });
  await app.wait(50);
  expect(of("job.stop").map((one) => one.id)).toContain(of("apps.onImage")[0].job);
  expect((await start({ auto: false })).names()).toEqual([]);
});
test("点名要装的：没成也收好；里面不是一个应用就说怎么办", async () => {
  const closed = { ...inside, already: false };
  const good = await start({ auto: false }, { mount: closed });
  await good.byHand();
  // 自己打开的，关掉就推出，不用另外推
  expect([good.names(), good.of("ui.toast").at(-1).text]).toEqual([["apps.mount", "apps.install", "job.stop", "ui.toast"], "Demo 更新到 2.0 了"]);
  const mine = await start({ auto: false });
  await mine.byHand();
  expect(mine.names()).toEqual(["apps.mount", "apps.install", "apps.eject", "job.stop", "ui.toast"]);
  for (const [apps, said] of [[[], "里面没有能直接放进去的应用。双击它，照里面说的装"], [["/a.app", "/b.app"], "里面有 2 个应用，双击它自己挑"]] as const) {
    const bad = await start({ auto: false }, { mount: { ...closed, apps } });
    await bad.byHand();
    expect([bad.names(), bad.of("ui.toast")[0]]).toEqual([["apps.mount", "job.stop", "ui.toast"], { text: said, failed: true }]);
  }
});
