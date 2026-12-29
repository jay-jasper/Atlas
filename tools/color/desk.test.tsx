import { expect, open, test } from "nsh/test";

const P3 = "color(display-p3 1 0.2 0.1)";
const IMAGE = { image: "", width: 40, height: 30, colors: [{ color: "oklab(0.7 0.1 0.1)", part: 0.8 }, { color: "oklab(0.4 0 -0.1)", part: 0.2 }] };
async function start(command: string, { platform = "macos", saved = {} as Record<string, unknown>, settings = {} as Record<string, unknown>, input = null as object | null } = {}) {
  const copied: string[] = [];
  const ran: string[] = [];
  const kept: Record<string, any> = { ...saved };
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.toast": null, "ui.close": null, "ui.key": null, "ui.open": null, "settings.all": { format: "HEX", ...settings }, "settings.set": null, "settings.list": [], "commands.hotkeyList": [],
    "selection.current": { files: ["/tmp/海边.png"] },
    "clipboard.write": async (data: any) => (copied.push(data.text), null),
    "db.run": async (steps: any) => steps.map(({ sql, params }: any) => {
      if (sql.startsWith("INSERT")) kept[params[0]] = JSON.parse(params[1]);
      return sql.startsWith("SELECT") && kept[params[0]] !== undefined ? [{ value: JSON.stringify(kept[params[0]]) }] : [];
    }),
    "program.run": async ({ name }: any) => (ran.push(name), { code: 0, err: "", out: JSON.stringify(name === "colorpick" ? P3 : IMAGE) }),
  };
  const app = await open("./App.tsx", { platform, locale: "zh-CN", width: 1000, height: 700, host: { handlers } } as never);
  await app.host.send("run", { command, input } as never);
  await app.wait(80);
  return { app, copied, ran, kept };
}

test("取色一步到：照设好的写法复制，再记下来，不开窗口", async () => {
  const { app, copied, kept } = await start("pick", { settings: { format: "Display P3" }, saved: { picked: ["#112233", P3] } });
  await app.waitUntil(() => copied.length > 0);
  expect(copied).toEqual([P3]);
  await app.wait(50);
  expect(kept.picked).toEqual([P3, "#112233"]);
});
test("选一个颜色，看写法和对比度；换成合格的那个", async () => {
  const { app, copied, kept } = await start("desk", { saved: { picked: ["#777777"] } });
  await app.waitFor("label:#777777");
  expect(app.shows("id:plate")).toBe(false);
  await app.press("label:#777777");
  await app.waitFor("大字合格，正文不合格，4.47 : 1");
  await app.press("label:复制 HSL：hsl(0 0% 46.7%)");
  await app.waitUntil(() => copied.length > 0);
  expect(copied).toEqual(["hsl(0 0% 46.7%)"]);
  await app.press("label:用它");
  await app.waitUntil(() => kept.picked.length === 2);
  await app.waitFor("text:/正文合格/");
});
test("删掉色板能放回来", async () => {
  const one = { id: "1", name: "海边", colors: ["#112233", "#445566"] };
  const { app, kept } = await start("desk", { saved: { palettes: [one] } });
  await app.press("label:更多");
  await app.chooseMenuItem("删掉色板");
  await app.waitUntil(() => kept.palettes.length === 0);
  await app.press("label:放回来");
  await app.waitUntil(() => kept.palettes.length === 1);
  expect(kept.palettes).toEqual([one]);
});
test("图片取色用访达里选中的那张，能存成色板", async () => {
  const { app, ran, kept } = await start("palette");
  await app.waitFor("80%");
  expect(ran).toEqual(["imgcolors"]);
  await app.host.send("act", { title: "存成色板" } as never);
  await app.waitUntil(() => kept.palettes?.length === 1);
  expect([kept.palettes[0].name, kept.palettes[0].colors.length]).toEqual(["海边", 2]);
});
test("Windows 上没有取色和图片取色，打进来的颜色照样留下", async () => {
  const { app, ran, kept } = await start("desk", { platform: "windows" });
  expect([app.shows("label:取色"), app.shows("label:从图片取")]).toEqual([false, false]);
  await app.type("label:打一个颜色", "Orange");
  await app.submit("label:打一个颜色");
  await app.waitUntil(() => kept.picked?.length === 1);
  expect(kept.picked).toEqual(["#ffa500"]);
  expect(app.shows("label:在屏幕上取另一个颜色")).toBe(false);
  expect(ran).toEqual([]);
});
test("对比度检查：带来的颜色当文字", async () => {
  const { app } = await start("contrast", { platform: "windows", input: { text: "#777" } });
  await app.waitFor("大字合格，正文不合格，4.47 : 1");
});
