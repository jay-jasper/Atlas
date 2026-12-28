import { closePanel, program, say, setting, toast, tool } from "atlas-sdk";

tool({
  area: {
    async run(input) {
      closePanel();
      const done = await program.json<{ height: number } | null>("scrollshot", ["area", setting<boolean>("keep") === false ? "no" : "keep", input.text ?? ""], { seconds: 3600 });
      if (done) toast(say(`长图已复制，${done.height} 像素高`, `Copied an image ${done.height} px tall`));
    },
  },
});
