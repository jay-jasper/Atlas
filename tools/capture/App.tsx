import { closePanel, files, program, say, selection, setting, toast, tool } from "atlas-sdk";
import { type Goal, hand, open } from "../shared/hand";

interface Done {
  to: "c" | "s" | Goal;
  file: string;
  /** 屏幕上的位置，左上角起，点。 */
  frame: [number, number, number, number];
  /** 没框，只取了颜色。 */
  color?: string;
}
async function shoot(mode: string, file?: string): Promise<void> {
  closePanel();
  const goals = await open();
  const done = await program.json<Done | null>("capture", [mode, setting<boolean>("keep") === false ? "no" : "keep", ["c", "s", ...goals].join(","), ...(file ? [file] : [])], { seconds: 3600 });
  if (!done) return;
  if (done.color) return toast(say(`已复制 ${done.color}`, `Copied ${done.color}`));
  if (done.to === "c") return toast(say("已复制", "Copied"));
  if (done.to === "s") return toast(say("已存到 图片/Atlas", "Saved to Pictures/Atlas"));
  await hand(done.to, done.to === "w" ? [] : [done.file], JSON.stringify(done.frame));
}
tool({
  area: { run: () => shoot("area") },
  again: { run: () => shoot("again") },
  screen: { run: () => shoot("screen") },
  timer: { run: () => shoot("timer") },
  edit: {
    async run(input) {
      const file = input.files?.[0] ?? (await selection.read().catch(() => null))?.files?.[0] ?? (await files.pick({ types: ["png", "jpg", "jpeg", "heic", "tiff", "gif", "webp"] }))[0];
      if (file) await shoot("edit", file);
    },
  },
});
