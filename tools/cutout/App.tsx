import { closePanel, program, say, toast, tool } from "atlas-sdk";
import { Files } from "../shared/files";

tool({
  area: {
    async run() {
      closePanel();
      if (await program.json<true | null>("cutout", ["area"], { seconds: 3600 })) toast(say("抠好了，已复制", "Cut out and copied"));
    },
  },
  file: {
    view: (input) => (
      <Files
        program="cutout"
        title={say("抠图", "Cut out")}
        types={["png", "jpg", "jpeg", "heic", "tiff", "webp"]}
        given={input.files}
        hint={say("拖图片进来，背景会变透明", "Drop images here to make the background transparent")}
        go={(n) => (n > 1 ? say(`抠 ${n} 张`, `Cut out ${n}`) : say("抠图", "Cut out"))}
      />
    ),
  },
});
