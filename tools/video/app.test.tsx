import { expect, open, test } from "nsh/test";

type Data = Record<string, any>;
async function start(command: string, files: string[], answers: Record<string, (data: Data) => unknown>) {
  const said: [string, Data][] = [];
  const handlers: Record<string, unknown> = { "tool.ready": null, "ui.set": null, "settings.all": {}, "commands.hotkeyList": [], "selection.current": { files }, "db.run": async (steps: any) => steps.map(() => []), "job.stop": null };
  for (const [name, answer] of Object.entries(answers)) handlers[name] = async (data: Data) => { said.push([name, data]); return answer(data); };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 720, height: 640, host: { handlers } } as never);
  await app.host.send("run", { command, input: null } as never);
  return { app, of: (what: string) => said.filter(([name]) => name === what).map(([, data]) => data) };
}

test("压视频一次一个；MP4 另起名字，没变小的说一声", async () => {
  let now = 0;
  let most = 0;
  const { app, of } = await start("shrink", ["/影/甲.mp4", "/影/乙.mov"], {
    "media.convert": async ({ path }) => {
      most = Math.max(most, ++now);
      await new Promise((done) => setTimeout(done, 50));
      now--;
      return path.includes("甲") ? null : { path: "/影/乙.mp4", size: 1_000_000, old: 4_000_000 };
    },
  });
  await app.waitFor("role:button[压缩]");
  await app.press("role:button[压缩]");
  await app.waitFor("从 4 MB 缩小到 1 MB，减少 75%");
  expect(app.shows("已经够小，未处理")).toBe(true);
  expect([most, ...of("media.convert").map((data) => data.add)]).toEqual([1, " 已压缩", undefined]);
});
test("转动图：估大小，按剪的那段和裁的那块做", async () => {
  const { app, of } = await start("gif", ["/影/甲.mov"], {
    "media.info": () => ({ seconds: 6, sound: false, width: 640, height: 360 }),
    "media.guess": () => ({ bytes: 500_000, count: 72, width: 640, image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" }),
    "media.convert": () => ({ path: "/影/甲.gif", size: 480_000, width: 640 }),
  });
  await app.waitFor("约 500 KB，72 帧");
  await app.press("role:button[转换为 GIF]");
  await app.waitFor("480 KB，640 px");
  expect(of("media.convert")[0]).toMatchObject({ as: "gif", from: 0, to: 6, fps: 12, width: 640, speed: 1, beside: "/影/甲.mov" });
});
