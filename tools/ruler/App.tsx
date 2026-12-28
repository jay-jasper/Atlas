import { clipboard, closePanel, program, say, setting, toast, tool } from "atlas-sdk";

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
});
