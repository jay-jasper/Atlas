// 做得久的事：能看进度、能停、能一直听。Atlas 的能力程序在做，工具这边不占内存也不卡。
import { host } from "nsh";
import { call, post } from "./host";

export interface Job<T> extends Promise<T> {
  /** 不要了。已经做完的不受影响；没做完就抛 `failed: stopped`。 */
  stop: () => void;
}
export interface JobOptions {
  /** 0 到 1。 */
  onProgress?: (at: number) => void;
}
/** 给 SDK 自己用：中途说的话。 */
interface Hearing extends JobOptions {
  onSay?: (what: unknown) => void;
}
type What = { progress?: number } | { say?: unknown } | { ended?: string | null };
const live = new Map<string, (what: What) => void>();
// 一加载就听，原因和 `program.ts` 一样
host.on("job", (data) => {
  const { id, what } = data as unknown as { id: string; what: What };
  live.get(id)?.(what);
});
let count = 0;

/** 做一次的。界面关了也接着做，要停就 `stop()`。 */
export function job<T>(name: string, data: object, options: Hearing = {}): Job<T> & { id: string } {
  const id = `${Date.now()}-${++count}`;
  live.set(id, (what) => {
    if ("progress" in what) options.onProgress?.(what.progress!);
    if ("say" in what) options.onSay?.(what.say);
  });
  const done = call<T>(name, { ...data, job: id }).finally(() => live.delete(id));
  return Object.assign(done, { id, stop: () => post("job.stop", { id }) });
}

/** 对开着的活说一句，例如暂停。程序重开以后不会再说；要记住的用 `set`。 */
export const tellJob = (id: string, data: object) => post("job.tell", { id, data, keep: false });

/** 停下用的。`set` 是换设置，Atlas 记着，能力程序崩了重开也照最后的来；返回还在不在做。 */
export interface Stop {
  (): void;
  /** 这件事的编号，另外的调用要指明是它时用。 */
  id: string;
  set: (now: object) => Promise<boolean>;
}
/** 一直听的。返回停下用的；`onEnd` 是听不下去了，例如文件夹没了。 */
export async function listen<T>(name: string, data: object, heard: (what: T) => void, onEnd?: (why: string) => void): Promise<Stop> {
  const id = `${Date.now()}-${++count}`;
  live.set(id, (what) => {
    if ("say" in what) heard(what.say as T);
    if ("ended" in what) {
      live.delete(id);
      onEnd?.(what.ended ?? "");
    }
  });
  const stop = () => {
    if (live.delete(id)) post("job.stop", { id });
  };
  try {
    await call(name, { ...data, job: id });
  } catch (error) {
    live.delete(id);
    throw error;
  }
  return Object.assign(stop, { id, set: (now: object) => call<boolean>("job.tell", { id, data: now, keep: true }) });
}
/** 画在屏幕上、能换样子的：叫它就收起，`set` 只写要换的几项。 */
export interface Showing<T> {
  (): void;
  set: (next: Partial<T>) => Promise<boolean>;
}
/** 用户自己收起来的不算出错，`done` 拿不到 `why`。 */
export const closed = (done?: (why?: string) => void) => (why: string) => done?.(why === "failed:closed" ? undefined : why);
