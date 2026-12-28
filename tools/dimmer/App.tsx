import { program, type Running, say, setting, toast, tool } from "atlas-sdk";

let helper: Promise<Running> | undefined;
let on = false;
async function set(next: boolean): Promise<void> {
  if (!next && !helper) return;
  helper ??= program.start("dimmer", [], { message() {}, end() { helper = undefined; on = false; } });
  await (await helper).send({ on: next, dark: Number(setting("dark") ?? 0.45) });
  on = next;
}
tool({
  toggle: {
    async run() {
      await set(!on);
      toast(on ? say("只有当前窗口是亮的", "Only the current window stays bright") : say("压暗关掉了", "Dimming is off"));
    },
  },
}, () => { if (setting<boolean>("on")) void set(true); });
