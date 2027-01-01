import { expect, open, test } from "nsh/test";

test("一打开就听；换麦克风停掉旧的；听不了写出来", async () => {
  const [asked, stopped]: [any[], string[]] = [[], []];
  let refuse = false;
  // Mac 的下拉菜单在测试里点不开，换成那边的单选来点
  const app = await open("./App.tsx", { platform: "windows", locale: "zh-CN", host: { handlers: {
    "tool.ready": null, "ui.set": null, "settings.all": {}, "commands.hotkeyList": [], "db.run": async (steps: any[]) => steps.map(() => []),
    "audio.mics": [{ id: "usb:1", name: "桌面麦克风" }],
    "audio.levels": async (data: any) => { asked.push(data); if (refuse) throw new Error("system:microphone"); return null; },
    "job.stop": async ({ id }: any) => void stopped.push(id),
  } } } as never);
  await app.host.send("run", { command: "show", input: null } as never);
  await app.waitUntil(() => asked.length === 1);
  await app.host.send("job", { id: asked[0].job, what: { say: { peak: [-0.5, -20], rms: [-12, -30] } } } as never);
  await app.waitFor("-0.5 dBTP");
  await app.press("role:radio[桌面麦克风]");
  await app.waitUntil(() => asked.length === 2);
  expect([asked.map((one) => [one.from, one.mic]), stopped]).toEqual([[["system", undefined], ["mic", "usb:1"]], [asked[0].job]]);
  // 最高值跟着清掉；旧的再说什么都不理
  await app.host.send("job", { id: asked[0].job, what: { say: { peak: [0, 0], rms: [0, 0] } } } as never);
  expect(app.count("-∞ dBTP")).toBe(2);
  refuse = true;
  await app.press("role:radio[麦克风]");
  await app.waitFor("系统不允许 Atlas 使用麦克风。请在“设置 › 隐私和安全性 › 麦克风”中打开");
});
