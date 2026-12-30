import { expect, open, test } from "nsh/test";

/** 假的程序和 AI：`answer` 是 AI 怎么答。看送回程序的是什么。 */
async function hear(words: string, answer: () => string) {
  const written: any[] = [];
  const nothing = Object.fromEntries(["tool.ready", "tool.problem", "ui.set", "ui.toast", "ui.window", "ai.stop"].map((name) => [name, null]));
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 980, height: 660, host: { handlers: {
    ...nothing, "settings.all": {}, "commands.hotkeyList": [], "db.run": async (steps: any[]) => steps.map(({ sql }) => (sql.startsWith("SELECT value") ? [{ value: JSON.stringify({ tidy: true }) }] : [])),
    "program.run": { code: 0, out: "[]", err: "" }, "program.start": 1, "program.write": async (data: any) => void written.push(JSON.parse(data.text)),
    "ai.ask": async () => ({ text: answer(), cut: false, link: "a" }),
  } } } as never);
  await app.wait(300);
  await app.host.send("program.line", { id: 1, line: JSON.stringify({ heard: words }) } as never);
  await app.wait(200);
  return written.filter((one) => one.do === "put").map((one) => one.text);
}

test("用 AI 整理：送回整理好的；没整理成就送回原话，不丢字", async () => {
  expect(await hear("嗯我明天到", () => " 我明天到。 ")).toEqual(["我明天到。"]);
  expect(await hear("嗯我明天到", () => { throw new Error("ai:network:连不上"); })).toEqual(["嗯我明天到"]);
  expect(await hear("嗯我明天到", () => "")).toEqual(["嗯我明天到"]);
});
