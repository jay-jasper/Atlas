import { expect, open, test } from "nsh/test";

/** 假的 Atlas：库里先存好东西，记下叫过什么。`says` 是正在听的那件事说了一句。 */
async function started(first: Record<string, unknown>, answers: Record<string, unknown> = {}) {
  const kept: Record<string, unknown> = { ...first };
  const told: string[] = [];
  const asked: [string, any][] = [];
  const jobs = new Map<string, number>();
  const names = ["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.toast", "ui.key", "widget.set", "commands.save", "job.stop", "clipboard.watch", "apps.onChange", "apps.open", "apps.quit", "system.onConnected", "system.onBattery", "system.onWake", "system.setSwitch", "audio.setVolume", "calendar.onChanged", "calendar.allow", "files.watch", "links.visit"];
  const quiet = Object.fromEntries(names.map((name) => [name, (data: any) => { asked.push([name, data]); if (data?.job) jobs.set(name, data.job); return name in answers ? answers[name] : true; }]));
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 800, height: 440, host: { handlers: {
    ...quiet, "settings.all": {}, "tools.list": [], "apps.all": [], "apps.running": [], "system.battery": { plugged: true, percent: 80 }, "system.connected": { speakers: [] }, "system.switches": [],
    ...Object.fromEntries(Object.entries(answers).filter(([name]) => !names.includes(name))),
    "notify.show": (data: unknown) => { told.push((data as { title: string }).title); return null; },
    "db.run": (steps: { sql: string; args?: unknown[]; params?: unknown[] }[]) => steps.map((step) => {
      const [name, value] = (step.args ?? step.params ?? []) as [string, string];
      if (step.sql.startsWith("INSERT")) kept[name] = JSON.parse(value);
      return step.sql.startsWith("SELECT value") && kept[name] ? [{ value: JSON.stringify(kept[name]) }] : [];
    }),
  } as never } } as never);
  await app.host.send("look", { chinese: true, bar: true } as never);
  await app.wait(150);
  const says = async (name: string, say: unknown) => { await app.host.send("job", { id: jobs.get(name), what: { say } } as never); await app.wait(100); };
  return { app, kept, told, asked, says, called: (name: string) => asked.filter(([one]) => one === name).map(([, data]) => data), log: () => (kept.log ?? []) as any[] };
}
const rule = (id: string, when: object, more: object = {}) => ({ id, name: id, on: true, when, then: [{ kind: "notify", text: `${id} {app}` }], ...more });
const LISTENING = ["clipboard.watch", "apps.onChange", "system.onConnected", "system.onBattery", "system.onWake", "calendar.onChanged", "calendar.allow", "files.watch"];

test("没有开着的就什么都不听；有哪种才听哪种，开机时不问日历权限", async () => {
  const none = await started({ rules: [{ ...rule("a", { kind: "wake" }), on: false }] });
  expect(none.asked.filter(([name]) => LISTENING.includes(name))).toEqual([]);
  const some = await started({ rules: [rule("a", { kind: "wake" }), rule("b", { kind: "event", moment: "start" }), rule("c", { kind: "clipboard" })] });
  expect(some.asked.map(([name]) => name).filter((name) => LISTENING.includes(name)).sort()).toEqual(["calendar.onChanged", "clipboard.watch", "system.onWake"]);
});
test("应用、显示器、电量：一开始那次不算，变了才算", async () => {
  const { says, told } = await started({ rules: [rule("front", { kind: "front", apps: ["m"] }), rule("open", { kind: "launch", apps: ["m"] }), rule("screen", { kind: "display", on: true }), rule("low", { kind: "battery", percent: 20 })] });
  const mail = { id: "m", name: "邮件" };
  await says("apps.onChange", { what: "front", app: mail });
  await says("system.onConnected", { displays: [{ id: "A", name: "A", inside: true }], speakers: [] });
  expect(told).toEqual([]);
  await says("apps.onChange", { what: "opened", app: mail });
  await says("apps.onChange", { what: "front", app: { id: "x", name: "X" } });
  await says("apps.onChange", { what: "front", app: mail });
  await says("system.onConnected", { displays: [{ id: "A", name: "A", inside: true }, { id: "B", name: "B", inside: false }], speakers: [] });
  for (const percent of [19, 18, 22, 19, 24, 19]) await says("system.onBattery", { plugged: false, percent });
  expect(told).toEqual(["open 邮件", "front 邮件", "screen ", "low ", "low "]);
});
test("附加条件对上了才做；没对上、没读到都不做，记下为什么", async () => {
  const only = { only: [{ kind: "power", on: true }] };
  const yes = await started({ rules: [rule("a", { kind: "wake" }, only)] });
  await yes.says("system.onWake", true);
  expect(yes.told).toEqual(["a "]);
  const no = await started({ rules: [rule("a", { kind: "wake" }, only)] }, { "system.battery": { plugged: false, percent: 50 } });
  await no.says("system.onWake", true);
  expect([no.told, no.log().map((one) => [Boolean(one.skip), one.text])]).toEqual([[], [[true, "因为未接通电源"]]]);
  const lost = await started({ rules: [rule("a", { kind: "wake" }, only)] }, { "system.battery": () => { throw new Error("failed:power"); } });
  await lost.says("system.onWake", true);
  expect([lost.told, lost.log()[0].text]).toEqual([[], "因为无法读取电源状态"]);
});
test("场景：对上就换，原来的样子先存下；上次没还原的接着还原", async () => {
  const scene = { id: "s", name: "公司", on: true, any: false, conditions: [{ kind: "power" }], set: { dark: "on", volume: "20" }, open: ["m"], close: true };
  const now = { "system.switches": [{ id: "dark", name: "深色", on: false }], "audio.volume": 50 };
  const one = await started({ scenes: [scene] }, now);
  expect([one.called("system.setSwitch"), one.called("audio.setVolume"), one.called("apps.open")]).toEqual([[{ id: "dark", on: true }], [{ percent: 20 }], [{ id: "m", quiet: true }]]);
  expect(one.kept["scene-now"]).toEqual({ scene: "s", was: { dark: "off", volume: "50" }, put: { dark: "on", volume: "20" }, opened: ["m"], close: true, asked: { dark: "on", volume: "20" } });
  const back = await started({ "scene-now": one.kept["scene-now"] }, { "system.switches": [{ id: "dark", name: "深色", on: true }], "audio.volume": 35 });
  // 音量被人调过，不动
  expect([back.called("system.setSwitch"), back.called("audio.setVolume"), back.called("apps.quit").map((one) => one.id)]).toEqual([[{ id: "dark", on: false }], [], ["m"]]);
});
test("大窗口：新建一条到选触发、选动作，用到的名单都读得出来", async () => {
  const { app } = await started({ rules: [rule("到点提醒", { kind: "time", at: "09:00" })] }, { "shortcuts.list": [{ id: "one", name: "整理桌面" }], "commands.hotkeyList": [], "ui.window": null });
  await app.host.send("run", { command: "desk", input: null } as never);
  await app.waitFor("到点提醒");
  await app.host.send("run", { command: "new", input: null } as never);
  await app.wait(400);
  await app.waitFor("到指定时间");
  await app.host.send("run", { command: "new-scene", input: null } as never);
  await app.wait(400);
});
