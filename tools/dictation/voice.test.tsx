import { expect, open, test } from "nsh/test";

/** 假的听写和 AI：`answer` 是 AI 怎么答，`fixes` 是词表。看送回程序的是什么。 */
async function start(answer: () => string, { tidy = true, fixes = [] as { from: string; to: string }[], said = [] as object[] } = {}) {
  const written: any[] = [];
  const toasts: string[] = [];
  const asked: string[] = [];
  let job = 0;
  const nothing = Object.fromEntries(["tool.ready", "tool.problem", "ui.set", "ui.window", "ai.stop"].map((name) => [name, null]));
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 980, height: 660, host: { handlers: {
    ...nothing, "ui.toast": (data: any) => void toasts.push(data.text ?? data.message ?? JSON.stringify(data)), "settings.all": {}, "commands.hotkeyList": [],
    "db.run": async (steps: any[]) => steps.map(({ sql, params }) => (sql.startsWith("SELECT value") ? [{ value: JSON.stringify(params[0] === "fixes" ? fixes : { tidy }) }] : sql.startsWith("SELECT id") ? said : [])),
    "speech.languages": [], "audio.mics": [], "speech.dictate": async (data: any) => { job = data.job; written.push(data.now); return true; }, "job.tell": async ({ data }: any) => { written.push(data); return true; },
    "ai.ask": async (data: any) => (asked.push(JSON.stringify(data)), { text: answer(), cut: false, link: "a" }),
  } } } as never);
  await app.wait(300);
  const tell = async (m: object) => { await app.host.send("job", { id: job, what: { say: m } } as never); await app.wait(200); };
  return { app, written, toasts, asked, tell, put: () => written.filter((one) => one.do === "put").map((one) => one.text) };
}
async function hear(words: string, answer: () => string, more = {}) {
  const one = await start(answer, more);
  await one.tell({ heard: words });
  return one;
}

test("用 AI 整理：送回整理好的；没整理成就送回原话，不丢字", async () => {
  expect((await hear("嗯我明天到", () => " 我明天到。 ")).put()).toEqual(["嗯我明天到"]); // 太短，不问
  expect((await hear("嗯我明天下午到", () => " 我明天下午到。 ")).put()).toEqual(["我明天下午到。"]);
  expect((await hear("嗯我明天下午到", () => { throw new Error("ai:network:连不上"); })).put()).toEqual(["嗯我明天下午到"]);
  expect((await hear("嗯我明天下午到", () => "")).put()).toEqual(["嗯我明天下午到"]);
});
test("AI 动了数字就用原话，并且说一声", async () => {
  const { put, toasts } = await hear("嗯预算是三百块", () => "预算是 3000 块。");
  expect(put()).toEqual(["嗯预算是三百块"]);
  expect(toasts.join().includes("AI 动了里面的数字")).toBe(true);
});
test("听错的词：不用 AI 也改；用 AI 时先改好再问，写回去的再改", async () => {
  const fixes = [{ from: "科瑟", to: "Cursor" }];
  const plain = await hear("打开科瑟", () => "", { tidy: false, fixes });
  expect([plain.put(), plain.asked.length, plain.written[0].fix]).toEqual([["打开Cursor"], 0, true]);
  const both = await hear("嗯帮我打开科瑟吧", () => "帮我打开科瑟吧。", { fixes });
  expect([both.put(), both.asked[0]!.includes("打开Cursor")]).toEqual([["帮我打开Cursor吧。"], true]);
});
test("换了应用没打出来，说清楚是哪个、怎么贴", async () => {
  const { tell, toasts } = await start(() => "");
  await tell({ text: "你好", typed: false, moved: "备忘录" });
  expect(toasts).toEqual(["你离开了“备忘录”，没有打出来。已复制，按 ⌘V 粘贴"]);
});
test("词表：写两格回车加上，去掉的放回格子里，整张能当文字改", async () => {
  const { app, written } = await start(() => "");
  await app.host.send("run", { command: "desk", input: null } as never);
  await app.waitFor("label:听成了什么");
  await app.type("label:听成了什么", "科瑟");
  await app.type("label:改成什么", "Cursor");
  await app.press("role:button[加上]");
  await app.waitFor("role:group[听成“科瑟”，改成“Cursor”]");
  expect(written.at(-1).fix).toBe(true);
  await app.press("role:button[一次改整张]");
  await app.clear("label:整张词表");
  await app.type("label:整张词表", "周雨安 = 周予安\n只有一半");
  await app.press("role:button[好了]");
  await app.waitFor("这行少了一半：只有一半");
  await app.clear("label:整张词表");
  await app.type("label:整张词表", "周雨安 = 周予安");
  await app.press("role:button[好了]");
  await app.waitFor("role:group[听成“周雨安”，改成“周予安”]");
  expect(app.count("role:group[听成“科瑟”，改成“Cursor”]")).toBe(0);
  await app.press("role:button[去掉 周雨安]");
  await app.press("role:button[加上]");
  await app.waitFor("role:group[听成“周雨安”，改成“周予安”]");
});
test("说过的话：搜索会重新找，又说了一句会自己出现", async () => {
  const said = [{ id: 1, text: "明天开会", at: 1 }, { id: 2, text: "买牛奶", at: 2 }];
  const { app, tell } = await start(() => "", { said });
  await app.host.send("run", { command: "desk", input: null } as never);
  await app.waitFor("明天开会");
  await app.type("label:找说过的话", "牛奶");
  await app.wait(300);
  expect([app.count("买牛奶"), app.count("明天开会")]).toEqual([1, 0]);
  await app.clear("label:找说过的话");
  said.push({ id: 3, text: "新说的", at: 3 });
  await tell({ text: "新说的", typed: true });
  await app.waitFor("新说的");
});
