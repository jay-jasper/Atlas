// 找重复的、找大文件、移到废纸篓。都在 Atlas 那边做，两页各找各的，关了窗口就停。
import { files as atlas, type Looked, type Looking, say, type Scanned } from "atlas-sdk";
import { signal } from "nsh";
import { type Group, type One, type Picked, without } from "./data";

/** 上次移走的结果。`kept` 是没动的，写着为什么；`problem` 是做到一半断了。 */
export interface Tidied { moved: number; freed: number; rough: boolean; kept: { path: string; why: string }[]; problem?: string }
const NONE: Looked = { seen: 0, cloud: 0, packages: 0, blocked: 0, read: 0, all: 0 };

const chosen = signal("");
/** 用户选的文件夹，两页用同一个。没选过是空的。 */
export const folder = () => chosen();

export type State = "none" | "going" | "stopped" | "done";
function finder(what: "twins" | "large") {
  const state = signal<State>("none");
  const problem = signal("");
  const count = signal(NONE);
  const groups = signal<Group[]>([]);
  const large = signal<One[]>([]);
  const picked = signal<Picked>({});
  const moving = signal(false);
  const result = signal<Tidied | null>(null);
  let one: Scanned | undefined;
  let waiting: { groups: Group[]; large: One[] } = { groups: [], large: [] };
  let later: ReturnType<typeof setTimeout> | undefined;
  /** 攒一小会儿再一起放上去，不然一行一行地闪。 */
  const flush = () => {
    if (later) clearTimeout(later);
    later = undefined;
    const some = waiting;
    waiting = { groups: [], large: [] };
    if (some.groups.length) groups.set([...groups(), ...some.groups]);
    if (some.large.length) large.set([...large(), ...some.large]);
  };
  const soon = () => void (later ??= setTimeout(flush, 150));
  const clear = () => {
    waiting = { groups: [], large: [] };
    flush();
    problem.set("");
    count.set(NONE);
    groups.set([]);
    large.set([]);
    picked.set({});
  };
  const reset = () => {
    one?.stop();
    one = undefined;
    clear();
    state.set("none");
    moving.set(false);
    result.set(null);
  };
  const files = () => [...groups().flatMap((group) => group.files), ...large()];
  return {
    state: () => state(), problem: () => problem(), count: () => count(), groups: () => groups(), large: () => large(), picked: () => picked(), moving: () => moving(), result: () => result(),
    dismiss: () => result.set(null),
    chosen: () => files().filter((row) => picked()[row.path]),
    pick(paths: Picked) { if (!moving()) picked.set(paths); },
    toggle(path: string, on: boolean) {
      if (moving()) return;
      const { [path]: _, ...rest } = picked();
      picked.set(on ? { ...rest, [path]: true } : rest);
    },
    reset,
    start() {
      reset();
      if (!chosen()) return;
      state.set("going");
      const on: Omit<Looking<never>, "found"> = {
        step: (now) => count.set(now),
        done: (stopped) => { flush(); state.set(stopped ? "stopped" : "done"); },
        // 中途断了，Atlas 自己从头再找，以前找到的不算了
        again: () => { clear(); state.set("going"); },
        end: (why) => {
          one = undefined;
          flush();
          state.set("stopped");
          problem.set(why || say("查找中断", "The search stopped partway"));
        },
      };
      one = what === "twins" ? atlas.same(chosen(), { ...on, found: (group) => { waiting.groups.push(group); soon(); } }) : atlas.large(chosen(), { ...on, found: (row) => { waiting.large.push(row); soon(); } });
    },
    /** 找着就不找了，移着就不接着移了；找到的都留着。 */
    stop: () => one?.enough(),
    async trash() {
      const paths = Object.keys(picked());
      if (moving() || state() === "going" || !paths.length) return;
      if (!one) throw new Error(say("请先重新查找", "Search again first"));
      const [mine, before, rows] = [one, count(), files()];
      result.set(null);
      moving.set(true);
      // 重复的要再比一遍内容，能说比到哪了
      count.set({ ...before, read: 0, all: what === "twins" ? 1 : 0 });
      try {
        const { moved, kept, problem } = await mine.tidy(paths, { onProgress: (at) => { if (mine === one && moving()) count.set({ ...before, read: at, all: 1 }); } });
        if (mine !== one) return;
        const gone: Picked = Object.fromEntries(moved.map(({ path }) => [path, true]));
        groups.set(without(groups(), gone));
        large.set(large().filter((row) => !gone[row.path]));
        picked.set({});
        result.set({ moved: moved.length, freed: moved.reduce((sum, row) => sum + row.frees, 0), rough: rows.some((row) => gone[row.path] && row.shared), kept, problem });
      } finally {
        if (mine === one) {
          if (state() !== "going") count.set(before);
          moving.set(false);
        }
      }
    },
    reveal: (path: string) => atlas.reveal(path),
  };
}
export type Finder = ReturnType<typeof finder>;
export const twins = finder("twins");
export const large = finder("large");

/** 换一个文件夹，在开着的那页马上找。另一页的不算数了。 */
export function look(path: string, page: Finder): void {
  if (twins.moving() || large.moving()) return;
  chosen.set(path);
  for (const one of [twins, large]) if (one !== page) one.reset();
  page.start();
}
export async function choose(page: Finder): Promise<void> {
  const [path] = await atlas.pick({ folders: true, files: false });
  if (path) look(path, page);
}
export function leave(): void {
  twins.reset();
  large.reset();
  chosen.set("");
}
