import { clipboard, closePanel, openWindow, program, say, setting, toast, tool } from "atlas-sdk";
import { effect, untracked } from "nsh";
import { again, Frames, show } from "./Frames";
import { Prefs } from "./Prefs";

tool({
  measure: {
    async run() {
      closePanel();
      const size = await program.json<string | null>("ruler", [setting<string>("unit") ?? "points"], { seconds: 3600 });
      if (!size) return;
      await clipboard.write({ text: size });
      toast(say(`已复制 ${size}`, `Copied ${size}`));
    },
  },
  frame: { view: () => <Frames /> },
  "frame-off": { run: () => show("") },
  settings: { window: { title: () => say("屏幕标尺的设置", "Screen ruler settings"), width: 600, height: 680, minWidth: 500, minHeight: 440, view: () => <Prefs /> } },
}, () => {
  // 框正画着时换了里面的线，马上照着画
  effect(() => {
    setting("lines");
    void untracked(again);
  });
}, undefined, () => openWindow("settings"));
