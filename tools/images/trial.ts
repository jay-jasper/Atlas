// 预览：选项一变，就拿现在看着的那张真做一遍，做好的由 Atlas 拿着，不碰用户的文件夹。一次只做一张，中间又变了就停下，做最新的。
import { image, release } from "atlas-sdk";
import { cleanup, effect, signal, untracked } from "nsh";
import { current, fits, job, madeOf, make, noteOf, options, type Pic, problem } from "./work";

export interface Trial {
  /** 试的是哪张、什么选项。 */
  key: string;
  path: string;
  file?: string;
  size?: number;
  width?: number;
  height?: number;
  note?: string;
  failed?: string;
}
export const trial = signal<Trial | null>(null);
export const trying = signal(false);
/** 两张要比的图，和它们切的是哪一处（`null` 是整张）。 */
export const views = signal<{ path: string; spot: [number, number] | null; before: string; after: string } | null>(null);
/** 放大看哪里，0 到 1。 */
export const spot = signal<[number, number] | null>(null);

const drop = (paths: string[]) => { if (paths.length) release(...paths.map((path) => ({ path, kind: "image" as const, size: 0 }))); };
/** 整张缩到窗口里放得下，或者以 `at` 为中心、按原图像素切一块。两张图切的是同一处。 */
function part(pic: Pic, at: [number, number] | null): Parameters<typeof image.view>[1] {
  if (!at) return { longest: 1600 };
  const [width, height] = [Math.min(1, 1200 / (pic.width ?? 1)), Math.min(1, 800 / (pic.height ?? 1))];
  const from = (middle: number, long: number) => Math.min(Math.max(middle - long / 2, 0), 1 - long);
  return { part: { x: from(at[0], width), y: from(at[1], height), width, height } };
}

/** 窗口开着时跟着变。 */
export function follow(): void {
  let wanted: { key: string; pic: Pic; at: [number, number] | null; ask: boolean; out?: { file: string; size?: number; note?: string } } | null = null;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gone = false;
  let going: { key: string; stop: () => void } | undefined;
  /** 上一次试出来的，只看别处时不用重做；`tried` 是 Atlas 替着拿的那个文件。 */
  let ready: Trial | undefined;
  let tried = "";
  let shown: string[] = [];
  const attempt = async (key: string, path: string): Promise<Partial<Trial>> => {
    try {
      const job = make(path, true);
      going = { key, stop: job.stop };
      const one = await job;
      return { ...(one ? { file: one.path, size: one.size, width: one.width, height: one.height } : {}), note: noteOf(one) };
    } catch (error) {
      return { failed: (error as Error).message };
    } finally {
      going = undefined;
    }
  };
  const pump = async () => {
    if (running) return;
    running = true;
    trying.set(true);
    while (wanted && !gone) {
      const now = wanted;
      const { path } = now.pic;
      const fresh = () => !gone && wanted === now;
      try {
        if (ready?.key !== now.key || ready.failed) {
          const made = now.out ?? (now.ask ? await attempt(now.key, path) : {});
          drop(tried ? [tried] : []);
          ready = { key: now.key, path, ...made };
          tried = now.out ? "" : (ready.file ?? "");
        }
        if (!fresh()) continue;
        const one = ready;
        // 没有做成的（选项没填好、已经够小、压不到），放原图
        const how = part(now.pic, now.at);
        const [before, after] = await Promise.all([image.view(path, how), one.file && one.file !== path ? image.view(one.file, how) : null]);
        const made = [before.path, ...(after ? [after.path] : [])];
        if (fresh()) {
          trial.set(one);
          views.set({ path, spot: now.at, before: before.path, after: (after ?? before).path });
          // 等新的画上去再放掉旧的
          setTimeout(drop, 1000, shown);
          shown = made;
        } else drop(made);
      } catch (error) {
        if (fresh()) trial.set({ key: now.key, path, failed: (error as Error).message });
      }
      if (wanted === now) wanted = null;
    }
    running = false;
    trying.set(false);
    if (gone) drop([...(tried ? [tried] : []), ...shown]);
  };
  effect(() => {
    const pic = current();
    const at = spot();
    clearTimeout(timer);
    wanted = null;
    if (!pic || pic.failed) return going?.stop();
    const done = madeOf(pic.path);
    const can = fits(pic.path) && !problem();
    // 做完的直接看成品；换掉原图的，原图已经不在那里了，不再试
    const out = done && !done.failed ? { file: done.out || undefined, size: done.out ? done.size : undefined, note: done.note } : undefined;
    const ask = can && !out;
    const next = { key: JSON.stringify([pic.path, job(), out ?? (ask ? options() : null)]), pic, at, ask, ...(out?.file ? { out: { ...out, file: out.file } } : {}) };
    if (going?.key !== next.key) going?.stop(); // 正在试的那张不要了
    // 打字、拖动时别每下都做
    timer = setTimeout(() => { wanted = next; void pump(); }, untracked(views)?.path === pic.path ? 300 : 30);
  });
  cleanup(() => {
    gone = true;
    clearTimeout(timer);
    trial.set(null);
    views.set(null);
    spot.set(null);
    going?.stop();
    // 试的那张是用户的图，不留着
    if (!running) drop([...(tried ? [tried] : []), ...shown]);
  });
}
