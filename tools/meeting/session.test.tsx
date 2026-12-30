import { expect, open, test } from "nsh/test";

test("听错的词，记下来之前就改好", async () => {
  const kept: any[][] = [];
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1080, height: 720, host: { handlers: {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.toast": null, "settings.all": {}, "commands.hotkeyList": [], "tools.can": [], "activity.set": null, "activity.end": null,
    "program.run": { code: 0, out: "[]", err: "" }, "program.start": 1, "program.write": true,
    "db.run": async (steps: any[]) => steps.map(({ sql, params }) => {
      if (sql.includes("INTO lines")) kept.push(params);
      if (sql.startsWith("SELECT value")) return [{ value: JSON.stringify(params[0] === "fixes" ? [{ from: "小琳", to: "小林" }] : { language: "zh-CN", app: "", mic: "", words: "", agreed: true }) }];
      return [];
    }),
  } } } as never);
  await app.host.send("run", { command: "toggle", input: null } as never);
  await app.wait(300);
  await app.host.send("program.line", { id: 1, line: JSON.stringify({ line: { id: "1", who: "them", at: 5, text: "小琳说明天能给" } }) } as never);
  await app.waitUntil(() => kept.length === 1);
  expect(kept[0]!.slice(1)).toEqual(["1", "them", 5, "小林说明天能给"]);
});
