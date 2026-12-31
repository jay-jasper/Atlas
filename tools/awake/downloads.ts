// 等下载文件夹里的都下完。浏览器和下载软件都给没下完的文件另起一个后缀。
import { files } from "atlas-sdk";

export interface Mark {
  size: number;
  changed: number;
}
export const unfinished = (name: string) => /\.(crdownload|download|part|partial|opdownload|aria2|!ut|!qb)$/i.test(name);

/** 还没下完的，按名字。 */
export async function look(folder = "~/Downloads"): Promise<Map<string, Mark>> {
  const all = (await files.list(folder)).filter((one) => unfinished(one.name));
  return new Map(await Promise.all(all.map(async (one): Promise<[string, Mark]> => {
    // Safari 的是一个文件夹，真的内容在里面
    const inside = one.folder ? await files.list(one.path).catch(() => []) : [];
    return [one.name, [one, ...inside].reduce((sum, { size, changed }) => ({ size: sum.size + size, changed: Math.max(sum.changed, changed) }), { size: 0, changed: 0 })];
  })));
}

/** 多久没动就当它停了；全没了以后再等一下，浏览器可能接着下一个。毫秒。 */
export const STILL = 600_000;
export const AFTER = 20_000;
const same = (a: Mark | undefined, b: Mark) => a?.size === b.size && a.changed === b.changed;

/** 很久没动的不算，不然以前下到一半丢下的会让电脑一直不睡。 */
export class Waiting {
  private live = new Map<string, { mark: Mark; at: number }>();
  private left = new Map<string, Mark>();
  private gone: number | null = null;
  private stuck = false;
  constructor(found: Map<string, Mark>, now: number) {
    for (const [name, mark] of found) {
      if (now - mark.changed < STILL) this.live.set(name, { mark, at: now });
      else this.left.set(name, mark);
    }
  }
  get none(): boolean {
    return this.live.size === 0;
  }
  /** 该停了就说为什么。 */
  next(found: Map<string, Mark>, now: number): "stalled" | "downloaded" | null {
    for (const name of [...this.live.keys()]) if (!found.has(name)) this.live.delete(name);
    for (const [name, mark] of found) {
      const old = this.live.get(name);
      if (old && same(old.mark, mark)) {
        if (now - old.at >= STILL) {
          this.live.delete(name);
          this.left.set(name, mark);
          this.stuck = true;
        }
      } else if (!same(this.left.get(name), mark)) {
        this.live.set(name, { mark, at: now });
        this.left.delete(name);
      }
    }
    if (this.live.size) {
      this.gone = null;
      return null;
    }
    this.gone ??= now;
    return this.stuck ? "stalled" : now - this.gone >= AFTER ? "downloaded" : null;
  }
}
