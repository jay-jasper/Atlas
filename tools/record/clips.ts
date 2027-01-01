// 录过的每一段：列表、封面、改名、删除。文件都在“图片/Atlas”，没有另外记。
import { program, say } from "atlas-sdk";
import { signal } from "nsh";
import { run } from "../shared/files";

export interface Clip {
  path: string;
  at: number;
  size: number;
  seconds: number;
  width: number;
  height: number;
  /** 摄像头还没合进这个文件。 */
  bare?: boolean;
}
const ask = <T,>(...args: string[]) => program.json<T>("record", args, { seconds: 60 });
export const clips = signal<Clip[] | null>(null);
/** 刚移到废纸篓的：原来在哪、现在在哪，挨着放。 */
export const trashed = signal<string[]>([]);

export const nameOf = (path: string) => path.split(/[\\/]/).at(-1)!.replace(/\.\w+$/, "");
/** 哪天几点录的。今年的不写年份。 */
export function whenOf(at: number, now = Date.now()): string {
  const [then, today] = [new Date(at), new Date(now)];
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  const time = `${then.getHours()}:${String(then.getMinutes()).padStart(2, "0")}`;
  if (days <= 0) return say(`今天 ${time}`, `Today ${time}`);
  if (days === 1) return say(`昨天 ${time}`, `Yesterday ${time}`);
  const date = say(`${then.getMonth() + 1} 月 ${then.getDate()} 日`, then.toDateString().slice(4, 10));
  return then.getFullYear() === today.getFullYear() ? `${date} ${time}` : say(`${then.getFullYear()} 年 ${date}`, `${date}, ${then.getFullYear()}`);
}

let last: Promise<unknown> = Promise.resolve();
/** 一次一个，后叫的一定看得到先做完的事。 */
export function load(): Promise<void> {
  const mine = last.catch(() => {}).then(async () => clips.set((await ask<Clip[]>("list")).sort((a, b) => b.at - a.at)));
  last = mine;
  return mine;
}
export const play = (path: string) => ask("play", path);
export const reveal = (path: string) => ask("reveal", path);
/** 正在把摄像头合进去的那段，和合到哪了。 */
export const joining = signal<{ path: string; at: number } | null>(null);
const joins = new Map<string, Promise<void>>();
let queue: Promise<unknown> = Promise.resolve();
/** 把摄像头合进看得见的那个文件，一次一段。同一段只做一次；没做成的，用到它时再试。 */
export function join(path: string): Promise<void> {
  const old = joins.get(path);
  if (old) return old;
  const mine = queue.then(async () => {
    joining.set({ path, at: 0 });
    try {
      const [one] = await run("recedit", { files: [path], join: true }, { step: (at) => joining.set({ path, at }) }).done;
      if (one?.failed) throw new Error(one.failed);
      clips.update((all) => all && all.map((c) => (c.path === path ? { ...c, bare: false } : c)));
    } finally {
      joining.set(null);
    }
  });
  joins.set(path, mine);
  queue = mine.catch(() => {});
  return mine;
}
/** 要把文件交出去以前：里面得有摄像头。 */
export async function whole(clip: Clip): Promise<void> {
  if (!clips()?.find((c) => c.path === clip.path)?.bare) return;
  // 前面没做成的，再试一次
  await join(clip.path).catch(() => { joins.delete(clip.path); return join(clip.path); });
}
/** 返回新的位置。 */
export async function rename(path: string, name: string): Promise<string> {
  const next = await ask<string>("rename", path, name);
  await load();
  return next;
}
export async function trash(path: string): Promise<void> {
  trashed.set((await ask<string[][]>("trash", path)).flat());
  await load();
}
export async function putBack(): Promise<void> {
  await ask("back", ...trashed());
  trashed.set([]);
  await load();
}

/** 内存里最多留几张封面。 */
const MOST = 200;
const covers = new Map<string, Promise<string>>();
const wanted = new Map<string, (src: string) => void>();
let fetching = false;
/** 封面，看到了才要，一次取几张。一个工具同时只能开八个程序，不能每张开一个。 */
export function cover(clip: Clip): Promise<string> {
  const id = `${clip.at} ${clip.path}`;
  const src = covers.get(id) ?? new Promise<string>((resolve) => wanted.set(clip.path, resolve));
  covers.delete(id); // 重新放到最后，最久没看的在前面
  covers.set(id, src);
  if (covers.size > MOST) covers.delete(covers.keys().next().value!);
  if (!fetching && wanted.size) {
    fetching = true;
    setTimeout(() => void fetchAll(), 16);
  }
  return src;
}
async function fetchAll(): Promise<void> {
  while (wanted.size) {
    const batch = [...wanted].slice(-6); // 后来的先拿，那才是正看着的
    for (const [path] of batch) wanted.delete(path);
    const found = await ask<{ path: string; image: string }[]>("covers", ...batch.map(([path]) => path)).catch((error: unknown) => {
      console.warn(String(error));
      return [];
    });
    for (const [path, done] of batch) done(found.find((one) => one.path === path)?.image ?? "");
  }
  fetching = false;
}
