import { overlay, say, setting, toast, tool } from "atlas-sdk";

let stop: Promise<() => void> | undefined;
async function turnOff(): Promise<void> {
  const was = stop;
  stop = undefined;
  (await was)?.();
}
function turnOn(): Promise<unknown> {
  const mine = overlay.dim(Number(setting("dark") ?? 0.45), () => { if (stop === mine) stop = undefined; });
  stop = mine;
  mine.catch(() => { if (stop === mine) stop = undefined; });
  return mine;
}
tool({
  toggle: {
    async run() {
      if (stop) {
        await turnOff();
        toast(say("压暗关掉了", "Dimming is off"));
      } else {
        await turnOn();
        toast(say("只有当前窗口是亮的", "Only the current window stays bright"));
      }
    },
  },
}, () => { if (setting<boolean>("on")) void turnOn(); });
