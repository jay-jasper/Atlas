import { clipboard, closePanel, image, keep, release, say, screen, toast, tool } from "atlas-sdk";
import { Files } from "../shared/files";

tool({
  area: {
    async run() {
      closePanel();
      const shot = await screen.pick();
      if (!shot) return;
      const made = await image.cutout(shot).finally(() => release(shot));
      await clipboard.write({ image: made.path });
      release(made);
      toast(say("抠好了，已复制", "Cut out and copied"));
    },
  },
  file: {
    view: (input) => {
      let count = 0;
      return (
        <Files
          make={async (file, onStop) => {
            const job = image.cutout(file);
            onStop(job.stop);
            const made = await job;
            const out = await keep(made, { beside: file, add: say(" 抠图", " cutout") });
            if (count === 1) await clipboard.write({ image: made.path });
            release(made);
            return { out, note: count === 1 ? say("也复制了", "Also copied") : "" };
          }}
          onFiles={(files) => { count = files.length; }}
          title={say("抠图", "Cut out")}
          types={["png", "jpg", "jpeg", "heic", "tiff", "webp"]}
          given={input.files}
          hint={say("拖图片进来，背景会变透明", "Drop images here to make the background transparent")}
          go={(n) => (n > 1 ? say(`抠 ${n} 张`, `Cut out ${n}`) : say("抠图", "Cut out"))}
        />
      );
    },
  },
});
