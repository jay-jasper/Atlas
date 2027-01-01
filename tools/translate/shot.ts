// 翻译图片里的字：框一块或者给一张图，认字，挨着的行合成一段再翻，译文写回原来的位置。
import { clipboard, closePanel, type Held, image, type JobOptions, language, release, type SeenLine, say, screen, showPicture, toast, vision, working } from "atlas-sdk";
import { asking, stoppable, translator, WINDOWS } from "../shared/models";
import { deepl } from "./deepl";
import { askAi, directions, now, options } from "./engine";
import { Trouble, troubleOf } from "./trouble";

export interface Block { x: number; y: number; width: number; height: number; line: number; text: string }
const wide = (char = "") => char >= "\u2E80";
/** 挨着的行合成一段，断开的句子才翻得通。左边对齐、字号差不多、行距不大，就是同一段。`size` 是图的像素，横竖才能一起比。 */
export function blocksIn(lines: SeenLine[], size: { width: number; height: number }): Block[] {
  const all: { lines: string[]; left: number; top: number; right: number; bottom: number; line: number }[] = [];
  for (const { text, box } of lines) {
    if (!/\p{L}/u.test(text)) continue;
    const [left, top, width, height] = [box.x * size.width, box.y * size.height, box.width * size.width, box.height * size.height];
    const same = all.findLast((b) => Math.abs(b.left - left) < height * 1.2 && Math.abs(b.line - height) < height * 0.3 && top - b.bottom < height * 0.8 && top > b.top && b.right - b.left > height * 8);
    if (same) {
      same.lines.push(text);
      [same.left, same.top, same.right, same.bottom] = [Math.min(same.left, left), Math.min(same.top, top), Math.max(same.right, left + width), Math.max(same.bottom, top + height)];
    } else all.push({ lines: [text], left, top, right: left + width, bottom: top + height, line: height });
  }
  return all.map((b) => ({
    x: b.left / size.width, y: b.top / size.height, width: (b.right - b.left) / size.width, height: (b.bottom - b.top) / size.height, line: b.line / size.height,
    text: b.lines.reduce((whole, line) => whole + (wide(whole.at(-1)) || wide(line[0]) ? "" : " ") + line),
  }));
}
/** 几段一起翻，最多同时 `many` 段，多了对方会拒绝。 */
async function together(texts: string[], many: number, one: (text: string) => Promise<string>): Promise<string[]> {
  const made: string[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: many }, async () => {
    for (let n = next++; n < texts.length; n = next++) made[n] = await one(texts[n]!);
  }));
  return made;
}
/** 用排第一的那家引擎，和翻文字的设置是同一份。返回译文和怎么停。`go` 是用户答应下载了，只有 Windows 上要先问。 */
function translateAll(texts: string[], go?: JobOptions): { done: Promise<string[]>; stop: () => void } {
  const engine = now().engines[0] ?? "system";
  const stops = new Set<() => void>();
  let stopped = false;
  const hold = (stop: () => void) => (stopped ? stop() : void stops.add(stop));
  const turn = async () => {
    const way = await directions(texts.join("\n"));
    if (engine === "deepl") return together(texts, 4, (text) => deepl(now().deepl, { text, to: way.to }, { hold }));
    if (engine === "ai") return together(texts, 2, (text) => askAi(text, way.to, { hold }));
    // 没下语言包的，用户叫它翻就是要翻，直接去下；Mac 上由系统问
    const job = language.translate(texts, { from: way.from || undefined, to: way.to, download: !WINDOWS || go !== undefined, onProgress: go?.onProgress });
    hold(job.stop);
    return job;
  };
  return { done: turn().catch((error: unknown) => { throw stopped ? new Trouble("stopped", "") : troubleOf(error); }), stop() { stopped = true; for (const stop of stops) stop(); } };
}

/** 框一块，或者翻一张图。`at` 是截图交来的，图在屏幕上原来的位置：左、上、宽、高。 */
export async function shot(file = "", at = ""): Promise<void> {
  await options.ready;
  closePanel();
  const taken: Held | null = file ? null : await screen.pick();
  if (!file && !taken) return;
  const from = taken ?? file;
  const mine = taken ? [taken] : [];
  try {
    const [lines, size] = await Promise.all([vision.text(from), image.info(from)]);
    const blocks = blocksIn(lines, size);
    if (!blocks.length) return toast(say("图片中未识别到文字", "No text found in the image"), true);
    const words = blocks.map((block) => block.text);
    const begin = (go?: JobOptions) => { const job = translateAll(words, go); return stoppable(job.done, job.stop); };
    const job = WINDOWS ? undefined : begin();
    const texts = job ? await working(say("正在翻译", "Translating"), job, job.stop) : await asking(translator((await directions(words.join("\n"))).to), say("正在翻译", "Translating"), begin);
    if (!texts) return;
    const made = await image.write(from, blocks.map((block, n) => ({ ...block, text: texts[n]! })));
    mine.push(made);
    await new Promise<void>((closed, failed) => {
      let place: number[] | undefined;
      try { place = JSON.parse(at || "null") ?? undefined; } catch { /* 没给位置就在中间 */ }
      const open = showPicture({
        picture: made, title: say("译文", "Translation"), at: place, other: { picture: from, other: say("查看原文", "Show original"), back: say("查看译文", "Show translation") },
        buttons: [say("复制译文", "Copy translation"), say("复制图片", "Copy image")],
        onPress: (n) => void clipboard.write(n ? { image: made.path } : { text: texts.join("\n\n") }).then(async () => {
          toast(say("已复制", "Copied"));
          (await open)();
          closed();
        }, (error: Error) => toast(error.message, true)),
      }, () => closed());
      open.catch(failed);
    });
  } catch (error) {
    if ((error as Trouble).why !== "stopped") throw error;
  } finally {
    release(...mine);
  }
}
