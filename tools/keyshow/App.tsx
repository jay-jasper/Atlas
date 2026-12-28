import { say, setting, toast, tool } from "atlas-sdk";
import { helper } from "../shared/helper";

const program = helper<{ access?: boolean; ready?: boolean }>("keyshow", (m) => {
  if (m.access === false) toast(say("要先在系统设置里给 Atlas“辅助功能”权限，给了马上能用", "Turn on Accessibility for Atlas in System Settings. It starts working right away"), true);
  if (m.ready) toast(say("按的快捷键会显示在屏幕上", "Shortcuts you press now show on screen"));
});
tool({
  toggle: {
    async run() {
      if (!program.on()) return program.send({ all: setting("which") === "all", place: setting("place") });
      await program.stop();
      toast(say("按键显示关了", "Key display is off"));
    },
  },
});
