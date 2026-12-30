import { expect, open, test } from "nsh/test";

/** 假的 Atlas：库里先存好几条规则，记下对本地程序说过的话。 */
async function started(rules: object[]) {
  const wrote: any[] = [];
  const kept: Record<string, unknown> = { rules };
  const told: string[] = [];
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.toast", "ui.key", "widget.set", "commands.save", "notify.show"].map((name) => [name, (data: unknown) => { if (name === "notify.show") told.push((data as { title: string }).title); return null; }]));
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 800, height: 440, host: { handlers: {
    ...quiet, "settings.all": {}, "tools.list": [], "program.start": 1, "program.run": { code: 0, out: "[]", err: "" },
    "db.run": (steps: { sql: string; args?: unknown[]; params?: unknown[] }[]) => steps.map((step) => {
      const [name, value] = (step.args ?? step.params ?? []) as [string, string];
      if (step.sql.startsWith("INSERT")) kept[name] = JSON.parse(value);
      return step.sql.startsWith("SELECT value") && kept[name] ? [{ value: JSON.stringify(kept[name]) }] : [];
    }),
    "program.write": (data: unknown) => { wrote.push(JSON.parse((data as { text: string }).text)); return true; },
  } as never } } as never);
  await app.host.send("look", { chinese: true, bar: true } as never);
  await app.wait(120);
  const says = async (line: object) => { await app.host.send("program.line", { id: 1, line: JSON.stringify(line) } as never); await app.wait(80); };
  return { app, wrote, kept, told, says, log: () => (kept.log ?? []) as any[] };
}
const note = (id: string, more: object = {}) => ({ id, name: id, on: true, when: { kind: "event", moment: "start" }, then: [{ kind: "notify", text: "{event} 开始了" }], ...more });

test("开机时只交代规则，不问日历权限；有附加条件的才要情形", async () => {
  const { wrote } = await started([note("a"), note("b", { only: [{ kind: "power", on: true }] }), { ...note("old"), when: { kind: "wake" } }]);
  expect(wrote.length).toBe(1);
  expect(wrote[0]).toEqual({ rules: [{ id: "a", when: { kind: "event", moment: "start" } }, { id: "b", when: { kind: "event", moment: "start" }, only: true }, { id: "old", when: { kind: "wake" } }] });
});
test("对上了才做；没对上、没读到都不做，记下为什么", async () => {
  const { says, told, log } = await started([note("b", { only: [{ kind: "power", on: true }] })]);
  await says({ fire: "b", with: { name: "例会", text: "例会" }, now: { plugged: true } });
  expect(told).toEqual(["例会 开始了"]);
  await says({ fire: "b", with: { name: "例会" }, now: { plugged: false } });
  await says({ fire: "b", with: { name: "例会" } });
  expect(told.length).toBe(1);
  expect(log().map((one) => [Boolean(one.skip), one.text])).toEqual([[true, "因为读不到电源的状态"], [true, "因为没插电"], [false, "通知“例会 开始了”"]]);
});
