import { clipboard, closePanel, openWindow, say, screen, setting, toast, tool } from "atlas-sdk";
import { effect, untracked } from "nsh";
import { again, Frames, show } from "./Frames";
import { Prefs } from "./Prefs";

const written = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
tool({
  measure: {
    async run() {
      closePanel();
      // 连着量了几段就是一行一段
      const found = await screen.measure({ unit: setting<"points" | "pixels">("unit") ?? "points" });
      if (!found?.sizes.length) return;
      const text = found.sizes.map(({ width, height }) => `${written(width)} × ${written(height)}`).join("\n");
      await clipboard.write({ text });
      const count = found.sizes.length;
      toast(count > 1 ? say(`已复制 ${count} 段，一行一段`, `Copied ${count} ${count === 1 ? "measurement" : "measurements"}, one per line`) : say(`已复制 ${text}`, `Copied ${text}`));
    },
  },
  frame: { view: () => <Frames /> },
  "frame-off": { run: () => show("") },
  settings: { window: { title: () => say("屏幕标尺设置", "Screen ruler settings"), width: 600, height: 680, minWidth: 500, minHeight: 440, view: () => <Prefs /> } },
}, () => {
  // 框正画着时换了里面的线，马上照着画
  effect(() => {
    setting("lines");
    void untracked(again);
  });
}, undefined, () => openWindow("settings"));
