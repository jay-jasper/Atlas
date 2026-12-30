// 和本地程序说话：找重复的、找大文件、移到废纸篓。两页各开各的，关了窗口就停。
import { files as dialogs, program, type Running, say } from "atlas-sdk";
import { signal } from "nsh";
import { type Group, type One, type Picked, without } from "./data";

export interface Count { seen: number; cloud: number; packages: number; blocked: number; read: number; all: number }
/** 上次移走的结果。`kept` 是没动的，写着为什么。 */
export interface Tidied { moved: number; freed: number; rough: boolean; kept: { path: string; why: string }[] }
interface Message {
  group?: Group;
  large?: One;
  step?: Count;
  done?: boolean;
  stopped?: boolean;
  refused?: string;
  moved?: { path: string; frees: number };
  kept?: { path: string; why: string };
  tidied?: boolean;
}
const NONE: Count = { seen: 0, cloud: 0, packages: 0, blocked: 0, read: 0, all: 0 };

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
  let one: Running | undefined;
  let turn = 0;
  let waiting: Message[] = [];
  let later: ReturnType<typeof setTimeout> | undefined;
  /** 攒一小会儿再一起放上去，不然一行一行地闪。 */
  const flush = () => {
    if (later) clearTimeout(later);
    later = undefined;
    const some = waiting.splice(0);
    const [more, rows] = [some.flatMap((m) => m.group ?? []), some.flatMap((m) => m.large ?? [])];
    if (more.length) groups.set([...groups(), ...more]);
    if (rows.length) large.set([...large(), ...rows]);
  };
  const reset = () => {
    turn++;
    void one?.stop();
    one = undefined;
    waiting = [];
    flush();
    state.set("none");
    problem.set("");
    count.set(NONE);
    groups.set([]);
    large.set([]);
    picked.set({});
    moving.set(false);
    result.set(null);
  };
  const files = () => [...groups().flatMap((group) => group.files), ...large()];
  let tidy = { gone: {} as Picked, freed: 0, rough: false, kept: [] as Tidied["kept"] };
  const settle = () => {
    groups.set(without(groups(), tidy.gone));
    large.set(large().filter((row) => !tidy.gone[row.path]));
    picked.set({});
    moving.set(false);
    result.set({ moved: Object.keys(tidy.gone).length, freed: tidy.freed, rough: tidy.rough, kept: tidy.kept });
  };
  const hear = (m: Message) => {
    if (m.step) count.set(m.step);
    else if (m.group || m.large) {
      waiting.push(m);
      later ??= setTimeout(flush, 150);
    } else if (m.refused) {
      problem.set(m.refused);
      state.set("stopped");
    } else if (m.done) {
      flush();
      state.set(m.stopped ? "stopped" : "done");
    } else if (m.moved) {
      tidy.gone[m.moved.path] = true;
      tidy.freed += m.moved.frees;
      tidy.rough ||= files().some((row) => row.path === m.moved!.path && row.shared);
    } else if (m.kept) tidy.kept.push(m.kept);
    else if (m.tidied) settle();
  };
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
    async start() {
      reset();
      const mine = turn;
      if (!chosen()) return;
      state.set("going");
      const end = (why: string) => {
        if (mine !== turn) return;
        one = undefined;
        flush();
        if (moving()) settle();
        if (state() === "going") state.set("stopped");
        problem.set(why || say("找到一半停了", "It stopped partway"));
      };
      try {
        const now = await program.start<Message>("diskuse", ["find"], { message: (m) => { if (mine === turn) hear(m); }, end: ({ err }) => end(err.trim()) });
        if (mine !== turn) return void now.stop();
        one = now;
        await now.send({ find: what, path: chosen() });
      } catch (error) {
        end((error as Error).message);
      }
    },
    stop: () => void one?.send({ stop: true }),
    async trash() {
      const paths = Object.keys(picked());
      if (moving() || state() === "going" || !paths.length) return;
      if (!one) throw new Error(say("要重新找一遍才能动", "Search again first"));
      tidy = { gone: {}, freed: 0, rough: false, kept: [] };
      result.set(null);
      moving.set(true);
      try {
        await one.send({ trash: paths });
      } catch (error) {
        moving.set(false);
        throw error;
      }
    },
    reveal: (path: string) => dialogs.reveal(path),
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
  void page.start();
}
export async function choose(page: Finder): Promise<void> {
  const [path] = await dialogs.pick({ folders: true, files: false });
  if (path) look(path, page);
}
export function leave(): void {
  twins.reset();
  large.reset();
  chosen.set("");
}
