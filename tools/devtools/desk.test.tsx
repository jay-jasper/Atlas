// 工作台里贴一条 curl：默认遮住，用户点了才带着密钥复制。
import { expect, open, test } from "nsh/test";

test("curl：看到的就是复制走的，换一条重新遮上", async () => {
  const copied: string[] = [];
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.window", "ui.open", "ui.toast", "ui.key", "ui.close", "results.set"].map((name) => [name, () => null]));
  const app = await open("./App.tsx", {
    platform: "macos", locale: "zh-CN", width: 1000, height: 680,
    host: { handlers: { ...quiet, "settings.all": { zones: "" }, "settings.list": [], "commands.hotkeyList": [], "clipboard.write": ({ text }: { text: string }) => { copied.push(text); return null; } } as never },
  } as never);
  await app.host.send("look", { chinese: true } as never);
  const run = async (text: string) => { await app.host.send("run", { command: "curl", input: { text } } as never); await app.wait(300); };
  await run("curl https://a.com -H 'Authorization: Bearer abc123'");
  expect(app.shows("text:Bearer ••••••")).toBe(true);
  await app.press("role:radio[Python]");
  await app.press("role:button[复制]");
  await app.press("role:button[密钥已隐藏]");
  await app.press("role:button[复制]");
  await app.wait(100);
  expect(copied.map((text) => text.includes("abc123"))).toEqual([false, true]);
  await run("curl https://b.com -H 'X-Token: zzz999'");
  expect(app.shows("role:button[密钥已隐藏]")).toBe(true);
  await run("curl https://b.com");
  expect([app.shows("role:button[密钥已隐藏]"), app.shows("role:button[包含密钥]")]).toEqual([false, false]);
});
