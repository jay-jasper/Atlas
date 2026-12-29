// 预览：选项一变，就拿现在看着的那张真做一遍，写在工具自己的文件夹里。一次只做一张，中间又变了就接着做最新的。
import { program } from "atlas-sdk";
import { cleanup, effect, signal, untracked } from "nsh";
import { current, fits, job, madeOf, options, problem } from "./work";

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

/** 窗口开着时跟着变。 */
export function follow(): void {
  let wanted: { key: string; path: string; ask: Record<string, unknown> | null; out?: { file: string; size?: number; note?: string } } | null = null;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gone = false;
  const pump = async () => {
    if (running) return;
    running = true;
    trying.set(true);
    while (wanted && !gone) {
      const now = wanted;
      const at = untracked(spot);
      const fresh = () => !gone && wanted === now;
      try {
        let one = untracked(trial);
        if (one?.key !== now.key || one.failed) {
          const made = now.out ?? (now.ask ? await program.json<Partial<Trial>>("images", ["try"], { input: JSON.stringify(now.ask), seconds: 120 }).catch((error: Error) => ({ failed: error.message, file: undefined })) : {});
          one = { key: now.key, path: now.path, ...made };
        }
        // 没有做成的（选项没填好、已经够小、压不到），放原图
        const both = await program.json<{ before: string; after: string }>("images", ["views", now.path, one.file ?? now.path, ...(at ? at.map(String) : [])], { seconds: 60 });
        if (fresh()) { trial.set(one); views.set({ path: now.path, spot: at, ...both }); }
      } catch (error) {
        if (fresh()) trial.set({ key: now.key, path: now.path, failed: (error as Error).message });
      }
      if (wanted === now) wanted = null;
    }
    running = false;
    trying.set(false);
  };
  effect(() => {
    const pic = current();
    spot();
    clearTimeout(timer);
    wanted = null; // 正在试的那张也不要了
    if (!pic || pic.failed) return;
    const done = madeOf(pic.path);
    const can = fits(pic.path) && !problem();
    // 做完的直接看成品；换掉原图的，原图已经不在那里了，不再试
    const out = done && !done.failed ? { file: done.out || undefined, size: done.out ? done.size : undefined, note: done.note } : undefined;
    const ask = can && !out ? { ...options(), file: pic.path } : null;
    const next = { key: JSON.stringify([pic.path, job(), out ?? ask]), path: pic.path, ask, ...(out?.file ? { out: { ...out, file: out.file } } : {}) };
    // 打字、拖动时别每下都做
    timer = setTimeout(() => { wanted = next; void pump(); }, untracked(views)?.path === pic.path ? 300 : 30);
  });
  cleanup(() => {
    gone = true;
    clearTimeout(timer);
    trial.set(null);
    views.set(null);
    spot.set(null);
    // 试的那张是用户的图，不留着
    program.run("images", ["forget"]).catch(() => {});
  });
}
