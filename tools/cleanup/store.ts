// 和本地程序说话：`look` 量能清的缓存，`clean` 移到废纸篓，`unpack` 拆开“系统数据”，只看。
import { program, type Running, say } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";
import type { Found } from "./data";
import { idOf, type Memory, type Past, type Size, thin } from "./growth";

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
  busy?: string;
}

/** 开着的程序，几处一起用，都不用了才停。 */
function helper<T>(command: string, on: { start: () => void; message: (message: T) => void; end: (problem: string) => void }) {
  let one: Running | undefined;
  let turn = 0;
  let users = 0;
  const stop = () => { turn++; void one?.stop(); one = undefined; };
  const start = async () => {
    stop();
    const mine = turn;
    on.start();
    try {
      const now = await program.start<T>("cleanup", [command], { message: (m) => { if (mine === turn) on.message(m); }, end: ({ err }) => { if (mine === turn) on.end(err.trim()); } });
      if (mine === turn) one = now;
      else void now.stop();
    } catch (error) {
      if (mine === turn) on.end((error as Error).message);
    }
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
export const looker = helper<{ rule?: Rule; done?: boolean }>("look", {
  start: () => { rules.set([]); measured.set(false); wrong.set(""); },
  message: (m) => (m.rule ? rules.set([...rules(), m.rule].sort((a, b) => b.size - a.size)) : measured.set(true)),
  end: (problem) => { if (!measured()) wrong.set(problem || say("量到一半停了", "It stopped partway")); measured.set(true); },
});

const cleaning = signal(false);
export const busy = () => cleaning();
export interface Cleaned { freed: number; done: number; skipped: string[] }
export async function clean(): Promise<Cleaned> {
  if (cleaning()) throw new Error(say("还在移，等它好了再来", "Still moving. Try again when it’s done"));
  cleaning.set(true);
  try {
    return await program.json<Cleaned>("cleanup", ["clean", ...chosen().map((r) => r.id)], { seconds: 600 });
  } finally {
    cleaning.set(false);
    setOnly(null);
    old = true;
    void looker.start();
  }
}
export const reveal = (id: string) => program.json("cleanup", ["reveal", id]);
export const openTrash = () => program.json("cleanup", ["trash"]);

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
/** 没单独列出来、但和以前比时要用的。 */
let minor: { id: string; own: number; shut: number }[] = [];
let blind: string[] = [];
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
export const unpacker = helper<{ item?: Found; minor?: (typeof minor)[number]; blind?: string; count?: number; edition?: string; /** 有没有完全磁盘访问。不叫 `access`，那个名字 SDK 留着用。 */ whole?: boolean; step?: boolean; disk?: Scan["disk"]; done?: boolean }>("unpack", {
  start() {
    flush();
    old = false;
    items.set([]);
    [minor, blind] = [[], []];
    progress.set({ began: Date.now(), edition: "", access: false, count: 0, steps: 0, state: "going", problem: "" });
  },
  message(m) {
    if (m.disk) return void progress.update((now) => now && { ...now, disk: m.disk });
    if (m.count !== undefined) return void progress.update((now) => now && { ...now, count: m.count!, edition: m.edition ?? "", access: m.whole ?? false });
    if (m.minor) return void minor.push(m.minor);
    if (m.blind) return void blind.push(m.blind);
    if (m.done) {
      flush();
      void remember();
      return void progress.update((now) => now && { ...now, state: "done", at: Date.now() });
    }
    if (m.item) waiting.push(m.item);
    if (m.step) steps++;
    later ??= setTimeout(flush, 150);
  },
  end(problem) {
    flush();
    progress.update((now) => (now?.state === "going" ? { ...now, state: "stopped", problem: problem || say("量到一半停了", "It stopped partway") } : now));
  },
});
const kept = saved<Memory>("sizes", { salt: "", all: [] });
const lost = signal("");
kept.ready.catch((error: Error) => lost.set(error.message));
export const memory = () => kept();
export const memoryTrouble = () => lost();
/** 量完了记一笔。没量完的不记，不然下次比就像少了东西。 */
async function remember(): Promise<void> {
  const { edition, access } = progress()!;
  const [seen, small, shut] = [items(), minor, blind];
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
export const openData = () => { if (!progress() || old || progress()!.state === "stopped") void unpacker.start(); };
export function stopScan(): void {
  if (progress()?.state !== "going") return;
  unpacker.stop();
  flush();
  progress.update((now) => now && { ...now, state: "stopped" });
}
