// 隔离加载一个工具：能运行到底、不报错就算过。没有网络，没有任何权限。
import { open, test } from "nsh/test";

test("能启动", async () => {
  const app = await open("./bundle.js", {
    host: { handlers: { "tool.ready": null, "tool.alive": null, "tool.problem": null, "ui.set": null, "settings.all": {} } },
  });
  app.host.send("ping", null);
  await app.wait(1000);
});
