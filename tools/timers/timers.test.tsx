import { expect, open, test } from "nsh/test";

/** 假的 Atlas：存的东西放在内存里，记下说过的话。 */
async function shown(settings: object = {}) {
  const kept = new Map<string, string>();
  const did: Record<string, any[]> = {};
  const note = (name: string) => (data: unknown) => { (did[name] ??= []).push(data); return null; };
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.window", "ui.open", "ui.toast", "ui.key", "notify.close", "widget.set", "notify.show", "activity.set", "menuBar.set"].map((name) => [name, note(name)]));
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 900, height: 700, host: { handlers: {
    ...quiet, "settings.all": { seconds: true, work: 25, short: 5, long: 15, every: 4, auto: true, ...settings }, "settings.list": [], "commands.hotkeyList": [],
    "db.run": (steps: unknown) => (steps as { sql: string; params?: any[] }[]).map(({ sql, params = [] }) => {
      if (sql.startsWith("INSERT OR REPLACE INTO saved")) kept.set(params[0], params[1]);
      if (sql.startsWith("INSERT OR REPLACE INTO sessions")) note("session")(params);
      return sql.startsWith("SELECT value") && kept.has(params[0]) ? [{ value: kept.get(params[0]) }] : [];
    }),
  } as never } } as never);
  await app.host.send("look", { chinese: true, bar: true } as never);
  await app.wait(80);
  const run = async (command: string, args?: object) => { await app.host.send("run", { command, input: args ? { args } : null } as never); await app.wait(40); };
  const last = (name: string) => did[name]?.at(-1);
  return { app, did, run, last, bar: () => (last("menuBar.set") as { parts: Record<string, unknown>[] }).parts };
}

test("专注：写目标、菜单栏先说它、告诉别的工具是哪一段；停掉记下时长", async () => {
  const { run, last, bar } = await shown();
  expect(bar()).toEqual([{ icon: "assets/bar.svg" }]);
  await run("new", { time: "3 分钟 泡面" });
  expect([Object.keys(bar()[0]!), bar()[1]!.text]).toEqual([["ring"], "3:00"]);
  await run("focus", { goal: "写周报" });
  expect([Object.keys(bar()[0]!), bar()[1]!.text]).toEqual([["meter"], "25:00"]);
  const said = last("activity.set");
  expect([said.id, said.title, said.note, said.until > Date.now()]).toEqual(["clock", "专注", "写周报", true]);
  expect(last("widget.set").rows.map((r: { title: string }) => r.title)).toEqual(["写周报", "泡面"]);
  await run("focus");
  expect([bar()[0], "until" in last("activity.set")]).toEqual([{ symbol: "pause" }, false]);
  await run("focus-stop");
  expect([last("session"), last("activity.set"), Object.keys(bar()[0]!)]).toEqual([undefined, { id: "clock", title: "" }, ["ring"]]); // 不到一分钟的不记
});
test("大窗口：写目标按回车就开始，跳到休息；窗口里也能开计时器", async () => {
  const { app, run, last } = await shown();
  await run("desk");
  await app.type("label:这次要做什么", "看书");
  await app.submit("label:这次要做什么");
  await app.wait(40);
  expect([last("activity.set").note, app.shows("role:button[暂停]")]).toEqual(["看书", true]);
  await app.press("role:button[跳过]");
  await app.wait(40);
  expect([last("activity.set").title, "note" in last("activity.set"), app.shows("05:00") || app.shows("5:00")]).toEqual(["休息", false, true]);
  await app.type("id:say", "10 分钟 煮蛋");
  await app.submit("id:say");
  await app.wait(40);
  expect(app.shows("煮蛋")).toBe(true);
});
test("小窗打开时没有选中的，也没有焦点", async () => {
  const { app } = await shown();
  await app.host.send("bar", { icon: { x: 900, y: 0, width: 60, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } });
  await app.wait(50);
  type Node = NonNullable<ReturnType<typeof app.accessibility>>;
  const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
  expect([app.shows("role:button[开始秒表]"), flat(app.accessibility()).filter((n) => n.selected).length]).toEqual([true, 0]);
});
test("计时到了：刘海岛里一直留着，按“知道了”才走，按“再一分钟”接着数", async () => {
  const { app, did, run, last } = await shown();
  const press = async (id: string, button: string) => { await app.host.send("activityButton", { id, button } as never); await app.wait(60); };
  await run("new", { time: "1 秒 泡面" });
  await app.waitUntil(() => last("activity.set")?.waiting === true, { timeout: 4000 });
  const up = last("activity.set");
  expect([up.title, up.since <= Date.now(), "until" in up, up.buttons.map((b: { id: string }) => b.id)]).toEqual(["泡面", true, false, ["more", "done"]]);
  await press(up.id, "more");
  expect(["waiting" in last("activity.set"), last("activity.set").until > Date.now(), did["notify.close"]!.length]).toEqual([false, true, 1]);
  await press(up.id, "done");
  expect(last("activity.set")).toEqual({ id: up.id, title: "" });
});
test("中键：停下图标旁的那个，再点接着走，不去停另一个；专注也一样；到了的就收掉", async () => {
  const { app, run, last, bar } = await shown();
  const middle = async () => { await app.host.send("barMiddle", {} as never); await app.wait(60); };
  const notes = () => last("widget.set").rows.map((r: { title: string; note: string }) => `${r.title} ${r.note}`);
  await middle(); // 什么都没有，不出错
  await run("new", { time: "3 分钟 泡面" });
  await run("new", { time: "9 分钟 煮蛋" });
  await middle();
  expect(notes()).toEqual(["泡面 已暂停", "煮蛋 9 分钟"]);
  await middle();
  expect(notes()).toEqual(["泡面 3 分钟", "煮蛋 9 分钟"]);
  await run("focus");
  await middle();
  expect(bar()[0]).toEqual({ symbol: "pause" });
  await run("focus-stop");
  await run("new", { time: "1 秒 茶" });
  await app.waitUntil(() => last("menuBar.set").alert === true, { timeout: 4000 });
  await middle();
  expect(notes()).toEqual(["泡面 3 分钟", "煮蛋 9 分钟"]);
});
