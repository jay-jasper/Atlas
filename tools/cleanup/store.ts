// 量能清的缓存、移到废纸篓；拆开“系统数据”，只看。都在 Atlas 那边做，这里只写成话。
import { AtlasError, caches, files, type Job, say } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";
import type { Found } from "./data";
import { idOf, type Memory, type Past, type Size, thin } from "./growth";
import { sorter, sweep, system } from "./sort";
import { clearable, spots, watched } from "./spots";

export interface Rule {
  id: string;
  name: string;
  /** 删了会怎样。 */
  what: string;
  /** 只看不删。 */
  look: boolean;
  /** 能清，但重来一次麻烦，不替用户勾。 */
  ask: boolean;
  /** 有几处读不到。 */
  missed: number;
  size: number;
  /** 谁正在用。 */
  busy?: string | null;
  /** 第一样在哪，“看看”用。 */
  first?: string | null;
}

/** 量一遍，几处一起用，都不用了才停。`begin` 开始量，换了一遍以后旧的不再说话。 */
function measurer(begin: (alive: () => boolean) => Job<unknown>[], end: (problem: string) => void) {
  let going: Job<unknown>[] = [];
  let turn = 0;
  let users = 0;
  const stop = () => { turn++; for (const one of going.splice(0)) one.stop(); };
  const start = () => {
    stop();
    const mine = turn;
    going = begin(() => mine === turn);
    Promise.all(going).then(() => { if (mine === turn) end(""); }, (error: Error) => {
      if (mine !== turn) return;
      stop();
      end(error.message);
    });
  };
  return { start, stop, enter: () => void users++, leave: () => { if (--users === 0) stop(); } };
}

// 清理页

const rules = signal<Rule[]>([]);
const measured = signal(false);
const wrong = signal("");
const picked = signal<Record<string, boolean>>({});
const single = signal<string | null>(null);
export const allRules = () => rules();
export const ready = () => measured();
export const trouble = () => wrong();
/** 从“系统数据”那页带过来的，只勾它一个。 */
export const only = () => single();
export const setOnly = (id: string | null) => { picked.set({}); single.set(id); };
export const can = (r: Rule) => !r.look && !r.busy && r.size > 0;
/** 能自动重建的默认勾上；用户改过的听用户的。 */
export const isPicked = (r: Rule) => can(r) && (picked()[r.id] ?? (single() ? r.id === single() : !r.ask));
export const pick = (id: string, on: boolean) => picked.set({ ...picked(), [id]: on });
export const chosen = () => rules().filter(isPicked);
export const total = () => chosen().reduce((all, r) => all + r.size, 0);
const add = (more: Rule[]) => rules.set([...rules(), ...more].sort((a, b) => b.size - a.size));
export const looker = measurer((alive) => {
  rules.set([]);
  measured.set(false);
  wrong.set("");
  const [free, seen] = [new Map(clearable().map((one) => [one.id, one])), new Map(watched().map((one) => [one.id, one]))];
  return [
    caches.look((all) => { if (alive()) add(all.flatMap((one) => { const words = free.get(one.id); return words ? [{ look: false, ask: false, ...words, ...one }] : []; })); }),
    files.weigh({ places: [...seen.values()].map(({ id, paths }) => ({ id, paths })) }, {
      // 不让看的地方装没装都不知道，不列
      some: (all) => { if (alive()) add(all.filter((one) => one.size !== undefined || one.lost !== one.shut).map((one) => ({ id: one.id, name: seen.get(one.id)!.name, what: seen.get(one.id)!.what, look: true, ask: false, size: one.size ?? 0, missed: one.lost ?? one.shut ?? 0, first: one.paths?.[0] }))); },
    }),
  ];
}, (problem) => { wrong.set(problem); measured.set(true); });

/** 正在移的走到哪了，0 到 1；没在移是 `null`。 */
const cleaning = signal<number | null>(null);
let clearing: Job<unknown> | undefined;
export const busy = () => cleaning() !== null;
export const cleanedPart = () => cleaning() ?? 0;
export const stopClean = () => clearing?.stop();
export interface Cleaned { freed: number; done: number; skipped: string[] }
export async function clean(): Promise<Cleaned> {
  if (busy()) throw new Error(say("正在移动，请完成后再试", "Still moving. Try again when it’s done"));
  cleaning.set(0);
  try {
    const now = caches.clear(chosen().map((r) => r.id), { onProgress: (at) => { if (busy()) cleaning.set(at); } });
    clearing = now;
    const { freed, done, left } = await now;
    const names = new Map(clearable().map((one) => [one.id, one.name]));
    return {
      freed, done, skipped: left.map(({ id, by, count, away }) => {
        const name = names.get(id) ?? id;
        return by ? say(`${name}：${by} 正在运行`, `${name}: ${by} is open`) : away ? say(`${name}：文件夹已指向其他位置，未移动`, `${name}: its folder points somewhere else, so it was left alone`) : say(`${name}：${count} 项受系统保护，未移动`, `${name}: macOS protected ${count} ${count === 1 ? "item" : "items"}`);
      }),
    };
  } catch (error) {
    if (error instanceof AtlasError && error.detail === "stopped") throw new Error(say("已停止，已移动的项目在废纸篓中", "Stopped. What was already moved is in the Trash"));
    throw error;
  } finally {
    clearing = undefined;
    cleaning.set(null);
    setOnly(null);
    old = true;
    looker.start();
  }
}
export const reveal = async (id: string) => { const first = rules().find((r) => r.id === id)?.first; if (first) await files.reveal(first); };
export const openTrash = () => files.showTrash();

// 系统数据

export interface Scan { /** 什么时候开始量的，量的是哪一份单子，有没有完全磁盘访问。 */ began: number; edition: string; access: boolean; count: number; steps: number; state: "going" | "stopped" | "done"; at?: number; problem: string; disk?: { total: number; free: number } }
const items = signal<Found[]>([]);
const progress = signal<Scan | null>(null);
export const found = () => items();
/** 没量过是 `null`。 */
export const scan = () => progress();
/** 清过东西，量过的不算数了。 */
let old = false;
let waiting: Found[] = [];
let steps = 0;
let sorted = sorter(false);
let later: ReturnType<typeof setTimeout> | undefined;
/** 攒一小会儿再一起放上去，不然一行一行地闪。 */
function flush(): void {
  if (later) clearTimeout(later);
  later = undefined;
  const [some, more] = [waiting, steps];
  [waiting, steps] = [[], 0];
  if (some.length) items.set([...items(), ...some]);
  if (more) progress.update((now) => now && { ...now, steps: now.steps + more });
}
export const unpacker = measurer((alive) => {
  waiting = [];
  steps = 0;
  flush();
  old = false;
  items.set([]);
  progress.set({ began: Date.now(), edition: "", access: false, count: 0, steps: 0, state: "going", problem: "" });
  const soon = () => void (later ??= setTimeout(flush, 150));
  const update = (more: Partial<Scan>) => progress.update((now) => now && { ...now, ...more });
  let whole: (yes: boolean) => void;
  const known = new Promise<boolean>((done) => (whole = done));
  const weighing = files.weigh({ places: spots().map(({ id, paths }) => ({ id, paths })), sweep: sweep() }, {
    start(about) {
      if (!alive()) return;
      sorted = sorter(about.whole);
      // 加一处是问系统的
      update({ count: about.count + 1, edition: about.edition, access: about.whole });
      whole(about.whole);
    },
    some(all, count) {
      if (!alive()) return;
      waiting.push(...all.flatMap((one) => sorted.take(one) ?? []));
      steps += count;
      soon();
    },
  });
  const asking = files.space("/", { system: true }).then(async (found) => {
    const access = await known;
    if (!alive()) return;
    update({ disk: { total: found.all, free: found.free } });
    waiting.push(...system(found, access));
    steps++;
    soon();
  });
  return [weighing, Object.assign(asking, { stop() {} })];
}, (problem) => {
  if (!problem) waiting.push(...[sorted.left() ?? []].flat());
  flush();
  if (!problem) void remember();
  progress.update((now) => now && (problem ? { ...now, state: "stopped", problem } : { ...now, state: "done", at: Date.now() }));
});
const kept = saved<Memory>("sizes", { salt: "", all: [] });
const lost = signal("");
kept.ready.catch((error: Error) => lost.set(error.message));
export const memory = () => kept();
export const memoryTrouble = () => lost();
/** 量完了记一笔。没量完的不记，不然下次比就像少了东西。 */
async function remember(): Promise<void> {
  const { edition, access } = progress()!;
  const [seen, small, shut] = [items(), sorted.minor, sorted.blind];
  try {
    await kept.ready;
    const salt = kept().salt || Array.from({ length: 4 }, () => Math.random().toString(36).slice(2)).join("");
    const sizes: Record<string, Size> = {};
    for (const one of [...seen, ...small]) if (one.own !== undefined && one.id !== "rest") sizes[idOf(one.id, salt)] = [one.own, one.shut ?? 0];
    const now: Past = { at: Date.now(), edition, access, sizes, blind: [...shut, ...seen.filter((one) => one.own === undefined).map((one) => one.id)].map((id) => idOf(id, salt)) };
    await kept.set({ salt, all: thin([now, ...kept().all]) });
  } catch (error) {
    lost.set((error as Error).message);
  }
}
/** 打开那一页才量；量过的留着。 */
export const openData = () => { if (!progress() || old || progress()!.state === "stopped") unpacker.start(); };
export function stopScan(): void {
  if (progress()?.state !== "going") return;
  unpacker.stop();
  flush();
  progress.update((now) => now && { ...now, state: "stopped" });
}
