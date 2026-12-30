import { expect, open, test } from "nsh/test";

const DAY = "大家好，今天说三件事。\n\n第二段从这里开始。";
/** 假的 Atlas：记下写进数据库的稿子和送给提词窗的话。 */
async function use(kept: unknown[], input: object | null, options: object = {}) {
  const [wrote, sent, ran, toasts]: [any[], any[], string[], string[]] = [[], [], [], []];
  const nothing = Object.fromEntries(["tool.ready", "tool.problem", "ui.set", "ui.window", "ui.close"].map((name) => [name, null]));
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1000, height: 740, host: { handlers: {
    ...nothing, "settings.all": {}, "commands.hotkeyList": [], "ui.toast": async (data: any) => void toasts.push(data.text),
    "db.run": async (steps: any[]) => steps.map(({ sql, params }) => {
      if (sql.startsWith("INSERT") && params[0] === "scripts") wrote.push(JSON.parse(params[1]));
      return !sql.startsWith("SELECT value") ? [] : params[0] === "scripts" ? [{ value: JSON.stringify(kept) }] : params[0] === "options" ? [{ value: JSON.stringify(options) }] : [];
    }),
    "program.run": async ({ args }: any) => (ran.push(args[0]), { code: 0, out: args[0] === "ready" ? JSON.stringify({ language: "zh-CN", name: "中文", pack: "ready", mic: "yes" }) : "true", err: "" }),
    "program.start": 1, "program.write": async (data: any) => { sent.push(JSON.parse(data.text)); return true; },
  } } } as never);
  await app.wait(200);
  if (input) { await app.host.send("run", input as never); await app.wait(400); }
  return { app, wrote, sent, ran, toasts };
}

test("以前存的稿子还在；点一段从那里开始；提词窗里改的快慢记得住", async () => {
  const { app, sent, ran } = await use([{ id: "1", title: "旧稿", text: DAY }], { command: "desk", input: null }, { pace: 1.5 });
  expect(app.shows("role:tab[旧稿]")).toBe(true);
  await app.press("role:button[从 0:01 开始]");
  await app.wait(200);
  expect(sent[0]).toMatchObject({ do: "open", text: DAY, at: DAY.indexOf("第二段"), pace: 1.5, mode: "even" });
  await app.host.send("program.line", { id: 1, line: JSON.stringify({ pace: 1.65 }) } as never);
  await app.wait(100);
  expect(app.shows("text:396 字/分")).toBe(true);
  // 没碰过跟读，不问麦克风
  expect(ran.includes("allow")).toBe(false);
  await app.press("role:radio[跟读]");
  await app.wait(200);
  expect(ran.includes("allow")).toBe(true);
  expect(sent.at(-1)).toEqual({ do: "set", mode: "follow" });
});
test("写的自动存；删了能撤销，回到原来的位置", async () => {
  const { app, wrote } = await use([{ id: "1", title: "一", text: "一一" }, { id: "2", title: "二", text: "二二" }], { command: "desk", input: { id: "2" } });
  await app.type("label:标题", "改过");
  await app.wait(800);
  expect(wrote.at(-1)[1].title).toContain("改过");
  await app.press("role:button[删掉这份]");
  await app.wait(200);
  expect(wrote.at(-1).map((one: any) => one.id)).toEqual(["1"]);
  await app.press("role:button[撤销]");
  await app.wait(200);
  expect(wrote.at(-1).map((one: any) => one.id)).toEqual(["1", "2"]);
});
test("命令：没有稿子就去写；没开着时说一声；跟读没开着就记下来", async () => {
  const none = await use([], { command: "again", input: null });
  expect(none.app.shows("label:标题")).toBe(true);
  expect(none.sent).toEqual([]);
  const { app, sent, toasts } = await use([{ id: "1", title: "一", text: "一一" }], { command: "pause", input: null });
  expect(toasts).toEqual(["提词器没有开着"]);
  await app.host.send("run", { command: "follow", input: null } as never);
  await app.wait(200);
  await app.host.send("run", { command: "again", input: null } as never);
  await app.wait(200);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ do: "open", text: "一一", mode: "follow" });
});
