import { program, say, toast, tool } from "atlas-sdk";

tool({
  toggle: {
    async run() {
      const on = await program.json<boolean>("fnkey", ["toggle"], { seconds: 10 });
      toast(on ? say("F1、F2 现在是功能键，按住 fn 调亮度", "F1, F2 are function keys now. Hold fn for brightness") : say("F1、F2 现在调亮度和音量，按住 fn 才是功能键", "F1, F2 change brightness and volume now. Hold fn for function keys"));
    },
  },
});
