import { clipboard, closePanel, openWindow, program, say, setting, toast, tool } from "atlas-sdk";
import { effect, untracked } from "nsh";
import { again, Frames, show } from "./Frames";
import { Prefs } from "./Prefs";

tool({
  measure: {
    async run() {
      closePanel();
      // 连着量了几段就是一行一段
      const sizes = await program.json<string | null>("ruler", [setting<string>("unit") ?? "points"], { seconds: 3600 });
      if (!sizes) return;
      await clipboard.write({ text: sizes });
      const count = sizes.split("\n").length;
      toast(count > 1 ? say(`已复制 ${count} 段，一行一段`, `Copied ${count} measurements, one per line`) : say(`已复制 ${sizes}`, `Copied ${sizes}`));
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
