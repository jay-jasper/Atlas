import { closePanel, program, say, setting, toast, tool } from "atlas-sdk";

let running = false;
tool({
  lock: {
    async run() {
      if (running) return;
      closePanel();
      running = true;
      // 一直开着才行：Atlas 退出，它的输入就断了，马上解开
      await program.start("keyclean", [String(setting("seconds") ?? 60)], {
        message() {},
        end({ code, err }) {
          running = false;
          if (code === 0) toast(say("键盘解开了", "Keyboard unlocked"));
          else if (err.trim() !== "access") toast(err.trim() || say("没有锁上", "Couldn’t lock"), true);
        },
      });
    },
  },
});
