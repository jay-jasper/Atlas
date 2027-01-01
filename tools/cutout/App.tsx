import { clipboard, closePanel, type From, type Held, image, keep, release, say, screen, toast, tool } from "atlas-sdk";
import { Files } from "../shared/files";
import { asking, CUTOUT, Download, gate, type Try, WINDOWS } from "../shared/models";

/** Windows 上第一次要下载模型，用户答应了才带 `download`。 */
const cut = (from: From): Try<Held> => (go) => image.cutout(from, go && { ...go, download: true });

tool({
  area: {
    async run() {
      closePanel();
      const shot = await screen.pick();
      if (!shot) return;
      const made = await (WINDOWS ? asking(CUTOUT, say("正在抠图", "Cutting out the subject"), cut(shot)) : image.cutout(shot)).finally(() => release(shot));
      if (!made) return;
      await clipboard.write({ image: made.path });
      release(made);
      toast(say("抠图完成，已复制", "Cut out and copied"));
    },
  },
  file: {
    view: (input) => {
      let count = 0;
      const model = gate();
      return (
        <Files
          make={async (file, onStop) => {
            const job = WINDOWS ? model.run(CUTOUT, cut(file)) : image.cutout(file);
            onStop(job.stop);
            const made = await job;
            const out = await keep(made, { beside: file, add: say(" 抠图", " cutout") });
            if (count === 1) await clipboard.write({ image: made.path });
            release(made);
            return { out, note: count === 1 ? say("同时已复制", "Also copied") : "" };
          }}
          onFiles={(files) => { count = files.length; }}
          title={say("抠图", "Cut out")}
          instead={model.now() && <Download panel cancel of={model} note={say("下载完成后会继续抠图", "It continues when the download finishes")} />}
          types={["png", "jpg", "jpeg", "heic", "tiff", "webp"]}
          given={input.files}
          hint={say("将图片拖到这里，背景将变为透明", "Drop images here to make the background transparent")}
          go={(n) => (n > 1 ? say(`抠 ${n} 张`, `Cut out ${n}`) : say("抠图", "Cut out"))}
        />
      );
    },
  },
});
