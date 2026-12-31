import { AtlasError, closePanel, input, say, setting, toast, tool } from "atlas-sdk";

let running = false;
tool({
  lock: {
    async run() {
      if (running) return;
      closePanel();
      running = true;
      try {
        await input.lock({ seconds: Number(setting("seconds") ?? 60) });
        toast(say("键盘解开了", "Keyboard unlocked"));
      } catch (error) {
        const { code, detail } = error instanceof AtlasError ? error : { code: "failed", detail: "" };
        // 问要不要允许时想得久了，就不突然把屏幕盖住
        if (code === "denied" && detail === "files") toast(say("可以锁了，再运行一次", "Ready. Run it once more to lock"));
        // 没有权限的，Atlas 自己会说明、带用户去开
        else if (code !== "denied" && code !== "system") toast(say("没有锁上", "Couldn’t lock"), true);
      } finally {
        running = false;
      }
    },
  },
});
