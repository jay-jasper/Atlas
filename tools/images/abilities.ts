// 给 AI 和“连着做”用的：参数由对方给，不碰窗口里正选着的选项。都存成新文件，不替换原图。
import { abilities, type AbilityInput, type AbilityRun, type ImageMake, type Job as Going, type MadeImage } from "atlas-sdk";
import { converted, fits, type Job, shrunk } from "./work";

/** 一张一张做。一张不成不影响别的，说清楚是哪张、为什么。 */
async function each(job: Job, files: string[], run: AbilityRun, make: (path: string) => Going<MadeImage | null>) {
  const made: object[] = [];
  for (const file of files) {
    if (run.stopped) break;
    if (!fits(file, job)) { made.push({ file, failed: "This kind of file isn't supported." }); continue; }
    try {
      const going = make(file);
      run.onStop(going.stop);
      const one = await going;
      made.push(one ? { file, saved: one.path, size: one.size, was: one.old, width: one.width, height: one.height } : { file, note: "Already small. Nothing was written." });
    } catch (error) {
      made.push({ file, failed: (error as Error).message });
    }
  }
  return { images: made };
}
abilities({
  convert: ({ files, to, quality, longest, strip }: AbilityInput, run) =>
    each("convert", files, run, (path) => converted(path, { to: to as ImageMake["as"], quality, steps: longest ? [{ do: "resize", longest }] : [], strip })),
  shrink: ({ files, quality, limit }: AbilityInput, run) => each("shrink", files, run, (path) => shrunk(path, { quality, limit: limit ?? 0 })),
});
