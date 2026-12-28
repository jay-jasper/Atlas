import { closePanel, say, setting, toast, tool } from "atlas-sdk";
import { helper } from "../shared/helper";

const program = helper("cursorhl");
let now = { halo: false, spot: false };
async function set(next: Partial<typeof now>): Promise<void> {
  now = program.on() ? { ...now, ...next } : { halo: false, spot: false, ...next };
  if (!now.halo && !now.spot) return program.stop();
  closePanel();
  await program.send({ ...now, ripple: setting<boolean>("ripple") !== false, size: Number(setting("size") ?? 24), color: setting("color") });
}
tool({
  halo: {
    async run() {
      await set({ halo: !(program.on() && now.halo) });
      toast(now.halo ? say("光标高亮开了", "Pointer highlight is on") : say("光标高亮关了", "Pointer highlight is off"));
    },
  },
  spot: {
    async run() {
      await set({ spot: !(program.on() && now.spot) });
      toast(now.spot ? say("聚光灯开了，再按一次关掉", "Spotlight is on. Run it again to turn it off") : say("聚光灯关了", "Spotlight is off"));
    },
  },
});
