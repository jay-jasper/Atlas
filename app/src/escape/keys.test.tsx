// 系统快捷键在主界面里要有反应。红绿灯平时藏着，藏法不对时 macOS 不肯最小化和关闭窗口。
import { expect, open, test } from "nsh/test";

test("红绿灯藏着时，⌘M 能最小化，⌘W 能关闭", async () => {
  const app = await open("./keys.stage.tsx", { width: 400, height: 300 });
  await app.press("text:打开");
  const main = app.window("atlas");
  await app.waitUntil(() => main.state() !== null);
  await app.wait(600); // 等红绿灯淡出
  await app.keyboard.press("mod+m");
  await app.waitUntil(() => main.state()?.minimized === true);
  await app.press("text:打开");
  await app.waitUntil(() => main.state()?.minimized === false);
  await app.keyboard.press("mod+w");
  await app.waitUntil(() => main.state() === null);
}, 60_000);
