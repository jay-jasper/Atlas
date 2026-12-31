// 量磁盘：一棵树、重复的和很久没动的大文件、几处各多大、能清的缓存。
// 都在 Atlas 那边做、留在那边，几百万个文件也不进工具的内存；界面关了记得 `stop()`，工具停了也会自动放掉。
// 只看名字和大小，要 `files.scan`；找重复要比内容，要能读那个文件夹；移走要 `files.tidy`；清缓存要 `caches.clear`。
import { call, why } from "./host";
import { type Job, job, type JobOptions, listen } from "./job";

export interface Tidied {
  /** 移到废纸篓的，和清空以后能腾出多少。 */
  moved: { path: string; frees: number }[];
  /** 没动的，`why` 能直接给用户看。 */
  kept: { path: string; why: string }[];
  /** 做到一半停了或断了，写着为什么；剩下的没动。 */
  problem?: string;
}
/** 一次扫描，留在 Atlas 那边。 */
export interface Scanned {
  /** 移到废纸篓。只认这次扫到的：变过的、最后一份、谁都不给的地方，都不动。 */
  tidy: (paths: string[], options?: JobOptions) => Job<Tidied>;
  /** 不扫了，扫到的留着，还能接着问、接着移。正在移的，移完手上这个就停，照常说移走了哪几个。 */
  enough: () => void;
  /** 不要了，全部放掉。 */
  stop: () => void;
}
export interface TreeState {
  files: number;
  size: number;
  /** 几个文件夹没有权限读。 */
  blocked: number;
  done: boolean;
  /** 第几遍。中途断过会自己从头再扫一遍，就大于 1；以前问到的先别丢，等新的扫到那里。 */
  round: number;
}
export interface Level {
  path: string;
  size: number;
  /** 不到 1 MB 的文件加起来。 */
  small: number;
  /** 从大到小，最多 400 个。 */
  rows: { name: string; size: number; folder: boolean }[];
  /** 上一层在哪，最外面那层是 `null`。 */
  up: string | null;
}
export interface Tree extends Scanned {
  /** 一个文件夹里有什么，不写就是最外面。扫的时候也能问，还没扫到的抛 `gone`。 */
  inside: (path?: string) => Promise<Level>;
  /** 最大的几个文件，不管在第几层。 */
  largest: (most: number, path?: string) => Promise<{ path: string; size: number }[]>;
}
export interface FoundFile {
  path: string;
  size: number;
  /** 移走能腾出多少。 */
  frees: number;
  /** 上次修改，毫秒。 */
  changed: number;
  /** 在别处还有一个名字（硬链接），移走不腾空间。 */
  tied: boolean;
  /** 和别的文件共用一块空间（APFS 克隆），能腾出多少说不准。 */
  shared: boolean;
  /** 上次打开、放进这个文件夹，找大文件时才有。系统没记是 `null`。 */
  opened?: number | null;
  added?: number | null;
}
/** 内容一模一样的几份。 */
export interface Copies {
  id: number;
  size: number;
  files: FoundFile[];
}
/** 看了几个，跳过了几个还在云上的、几个应用和图库、几个读不了的；比到第几个字节，一共要比多少。 */
export interface Looked {
  seen: number;
  cloud: number;
  packages: number;
  blocked: number;
  read: number;
  all: number;
}
export interface Looking<T> {
  found: (one: T) => void;
  step?: (count: Looked) => void;
  /** 找完了。`stopped` 是叫了 `enough`。 */
  done: (stopped: boolean) => void;
  /** 中途断了，从头再找：以前找到的都不算了。 */
  again: () => void;
  /** 找不成，写着为什么。 */
  end: (problem: string) => void;
}
export interface Weighed {
  id: string;
  /** 在但看不到的没有这一项。 */
  size?: number;
  /** 自己一共多大，和别的几处共用的也算；和以前比时用它。 */
  own?: number;
  /** 有几处没让看，实际更大。 */
  shut?: number;
  /** 最近一次改动，毫秒。 */
  changed?: number;
  /** 真的有、看得到的几处。 */
  paths?: string[];
  /** 里面最大的几个。 */
  parts?: { path: string; size: number }[];
  /** 是哪个应用的，系统自己的是 `macOS`。只有 `sweep` 出来的才认。 */
  owner?: string | null;
  /** 几处看不到，`home` 是在个人文件夹里。 */
  lost?: number;
  home?: boolean;
}
export interface Cache {
  id: string;
  size: number;
  /** 有几处读不到，或者被换到了别的地方。 */
  missed: number;
  /** 谁正在用，这时清不了。 */
  busy?: string | null;
  /** 第一样在哪，给 `files.reveal`。 */
  first?: string | null;
}
/** 没清成的：`by` 是谁开着，`count` 是几样系统不让动，`away` 是几处文件夹被换成了指到别处的替身，没有碰。 */
export interface Cleared {
  freed: number;
  done: number;
  left: { id: string; by?: string; count?: number; away?: number }[];
}

type Said = { began?: true; step?: Looked; done?: boolean; stopped?: boolean } & Record<string, unknown>;
let count = 0;
function hold(name: string, path: string, heard: (what: Said, round: number) => void, end: (problem: string) => void): Scanned & { scan: string } {
  const scan = `${Date.now()}-${++count}`;
  let round = 0;
  let gone = false;
  let stop: (() => void) | undefined;
  const hear = (what: Said) => {
    if (gone) return;
    if (what.began) round++;
    heard(what, round);
  };
  listen<Said>(name, { path, scan }, hear, (code) => { if (!gone) end(why(code)); }).then(
    (made) => { if (gone) made(); else stop = made; },
    (error: Error) => { if (!gone) end(error.message); },
  );
  return {
    scan,
    tidy(paths, options = {}) {
      type One = { moved?: Tidied["moved"][number]; kept?: Tidied["kept"][number] };
      const said: One[] = [];
      const sum = (all: One[]): Tidied => ({ moved: all.flatMap((one) => one.moved ?? []), kept: all.flatMap(({ kept }) => (kept ? { path: kept.path, why: why(kept.why) } : [])) });
      const going = job<One[]>("files.tidy", { scan, paths }, {
        onSay(what) {
          const { step } = what as { step?: Looked };
          if (!step) said.push(what as One);
          else if (step.all) options.onProgress?.(Math.min(1, step.read / step.all));
        },
      });
      const done = going.then(sum, (error: Error) => {
        // 移走了几个才断的，要让用户知道是哪几个
        if (!said.length) throw error;
        return { ...sum(said), problem: error.message };
      });
      return Object.assign(done, { stop: going.stop });
    },
    enough: () => void call("files.enough", { scan }).catch(() => {}),
    stop() {
      gone = true;
      stop?.();
    },
  };
}
const look = <T>(name: string, key: string, path: string, on: Looking<T>): Scanned => hold(name, path, (what, round) => {
  if (what.began && round > 1) on.again();
  if (what[key]) on.found(what[key] as T);
  if (what.step) on.step?.(what.step);
  if (what.done) on.done(what.stopped === true);
}, on.end);

/** 扫一个文件夹，`/` 是整个磁盘。`heard` 每 0.4 秒说一次扫到哪了，这时再问要看的那一层。返回的 `tidy` 能移走几项，只有它要 `files.tidy`。 */
export function scan(path: string, heard: (now: TreeState) => void, end: (problem: string) => void): Tree {
  const { scan, ...kept } = hold("files.scan", path, (what, round) => {
    heard(what.began ? { files: 0, size: 0, blocked: 0, done: false, round } : { ...(what as unknown as TreeState), round });
  }, end);
  return {
    ...kept,
    inside: (path) => call<Level>("files.inside", { scan, path }),
    largest: (most, path) => call("files.inside", { scan, path, largest: most }),
  };
}
/** 找内容一模一样的，1 MB 以下的不看。大小一样的才比内容，比的结果只有是不是一样，内容不给工具。 */
export const same = (path: string, on: Looking<Copies>) => look("files.same", "group", path, on);
/** 找 100 MB 以上的文件，和上次什么时候用过。 */
export const large = (path: string, on: Looking<FoundFile>) => look("files.large", "large", path, on);
/**
 * 几处地方各多大，量好几处说几处。`places` 一项可以有好几处，一项里面归别项的不重复算；`cache:编号` 是 Atlas 认得的一种缓存。
 * `sweep` 是一个文件夹里每一样各算各的，编号是 `at.` 加位置。`start` 说有几处、单子的指纹、有没有“完全磁盘访问”。
 */
export const weigh = (
  what: { places?: { id: string; paths: string[] }[]; sweep?: { inside: string; except?: string[]; hidden?: boolean }[] },
  on: { start?: (about: { count: number; edition: string; whole: boolean }) => void; some: (all: Weighed[], steps: number) => void },
): Job<void> => {
  type About = { count: number; edition: string; whole: boolean };
  type Batch = { some: Weighed[]; steps: number; about?: About };
  let started = false;
  const start = (about: About) => { if (!started) on.start?.(about); started = true; };
  const going = job<Batch>("files.weigh", what, { onSay: (said) => ("some" in (said as object) ? on.some((said as Batch).some, (said as Batch).steps) : start(said as About)) });
  // 最后一批跟着回答一起来
  return Object.assign(going.then(({ some, steps, about }) => { if (about) start(about); on.some(some, steps); }), { stop: going.stop });
};
/** 磁盘一共多大、还剩多少（和访达说的一样）。`system` 加上系统单独放的几个卷和有几个本机快照，要多等一会儿。 */
export const space = (path = "/", options: { system?: boolean } = {}) =>
  call<{ all: number; free: number; volumes?: { role: "VM" | "Preboot" | "Recovery" | "Update"; size: number }[]; snapshots?: number }>("files.space", { path, ...options });

/** 能自动重建的缓存。有哪几种、在哪由 Atlas 定，工具只说编号。Windows 上还没有。 */
export const caches = {
  /** 各占多少，这台电脑上没有的不说。 */
  look(some: (all: Cache[]) => void): Job<void> {
    const hear = (said: unknown) => some((said as { some: Cache[] }).some);
    const going = job("caches.look", {}, { onSay: hear });
    return Object.assign(going.then(hear), { stop: going.stop });
  },
  /** 移到废纸篓。正在用的不动。 */
  clear: (ids: string[], options?: JobOptions): Job<Cleared> => job("caches.clear", { ids }, options),
};
