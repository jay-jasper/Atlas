// 真的按键走一遍。笔记是编的，数据库是假的。
import { expect, open, test } from "nsh/test";

async function writing(text: string) {
  const copied: { text: string; html?: string }[] = [];
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.window", "ui.open", "ui.toast", "ui.key", "ui.close", "widget.set"].map((name) => [name, () => null]));
  const app = await open("./App.tsx", {
    platform: "macos", locale: "zh-CN", width: 640, height: 400,
    host: { handlers: {
      ...quiet, "settings.all": {}, "settings.list": [], "commands.hotkeyList": [], "clipboard.write": (data: { text: string; html?: string }) => { copied.push(data); return null; },
      "db.run": (steps: unknown) => (steps as { sql: string }[]).map(({ sql }) => (sql.startsWith("SELECT") ? [{ id: "a", text, pinned: 0, at: 1, gone: null }] : [])),
    } as never },
  } as never);
  await app.host.send("look", { chinese: true } as never);
  await app.host.send("run", { command: "write", input: { id: "a" } } as never);
  await app.wait(200);
  const act = async (title: string) => { await app.host.send("act", { title } as never); await app.wait(100); };
  return { app, copied, act, now: async () => { await act("复制全部"); return copied.at(-1)!.text; } };
}
test("打字、回车接列表，空项回车退出", async () => {
  const { app, now } = await writing("");
  // 一个一个来：接上的符号要等光标到位才写
  const type = async (key: string) => { await app.type("id:note", key); await app.wait(50); };
  for (const key of ["- a", "\n", "b", "\n"]) await type(key);
  expect(await now()).toBe("- a\n- b\n- ");
  for (const key of ["\n", "c"]) await type(key);
  expect(await now()).toBe("- a\n- b\nc");
});
test("输入法选字时不接列表", async () => {
  const { app, now } = await writing("- ");
  await app.compose("id:note", "ni");
  await app.wait(50);
  await app.compose("id:note", "");
  expect(await now()).toBe("- ");
});
test("看排好的样子时点方框打勾，复制同时给原文和排版", async () => {
  const { app, act, copied, now } = await writing("- [ ] 买菜\n- [x] 洗碗");
  await act("看排好的样子");
  await app.press("role:checkbox >> nth=0");
  await app.wait(100);
  expect([await now(), copied.at(-1)!.html!.includes("☑ 买菜")]).toEqual(["- [x] 买菜\n- [x] 洗碗", true]);
});
