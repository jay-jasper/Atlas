// 读一次、记住用户选的文件夹和看过什么。只读，读的事在 `scan.ts`。
import { files, say, toast } from "atlas-sdk";
import { computed, signal, untracked } from "nsh";
import { saved } from "../shared/saved";
import { type Agent, dismiss, type Quiet, type Row, rowsOf, type Scan, type Seen, settle } from "./model";
import { scanAll } from "./scan";

/** 用户加的项目，和放在别处的配置文件夹。从访达打开的 Atlas 读不到终端里设的变量，只能让用户选。 */
export const folders = saved<string[]>("folders", []);
export const extra = saved<{ agent: Agent; path: string }[]>("extra", []);
const seen = saved<Seen | null>("seen", null);
const quiet = saved<Quiet>("quiet", {});

export const scan = signal<Scan | null>(null);
export const trouble = signal("");
export const busy = signal(false);
let last = 0;
let again = false;
export async function load(): Promise<void> {
  if (untracked(busy)) return void (again = true);
  busy.set(true);
  try {
    await Promise.all([folders.ready, extra.ready, seen.ready, quiet.ready]);
    const found = await scanAll(untracked(() => ({ folders: folders(), extra: extra() })));
    // 第一次、刚加进来的项目：先记下，不算新的
    const old = untracked(seen);
    const next = settle(found, old, []);
    if (!old || Object.keys(next.items).length !== Object.keys(old.items).length || next.roots.length !== old.roots.length) await seen.set(next);
    scan.set(found);
    trouble.set("");
  } catch (error) {
    trouble.set((error as Error).message || say("读取失败", "Couldn’t read the skills"));
  } finally {
    last = Date.now();
    busy.set(false);
  }
  if (again) { again = false; await load(); }
}
/** 窗口切到最前时再读，刚读过就算了。 */
export const refresh = () => { if (Date.now() - last > 3000) void load(); };

export const rows = computed(() => (scan() ? rowsOf(scan()!, seen(), quiet()) : []));
export async function know(which: Row[]): Promise<void> {
  const next = dismiss(scan()!, seen(), quiet(), which);
  await quiet.set(next.quiet);
  await seen.set(next.seen);
}

export async function addFolder(): Promise<void> {
  const picked = (await files.pick({ folders: true, files: false, many: true })).filter((path) => !folders().includes(path));
  if (!picked.length) return;
  await folders.set([...folders(), ...picked]);
  await load();
}
/** 技能放在别处，用快捷方式连过来的：选一下那个文件夹，以后就能看。 */
export async function allowFolder(): Promise<void> {
  if ((await files.pick({ folders: true, files: false, many: true })).length) await load();
}
export async function dropFolder(path: string): Promise<void> {
  await folders.set(folders().filter((one) => one !== path));
  await load();
}
export async function addExtra(agent: "claude" | "codex"): Promise<void> {
  const [path] = await files.pick({ folders: true, files: false });
  if (!path) return;
  if (extra().some((one) => one.path === path)) return toast(say("这个文件夹已添加", "That folder is already added"));
  await extra.set([...extra(), { agent, path }]);
  await load();
}
export async function dropExtra(path: string): Promise<void> {
  await extra.set(extra().filter((one) => one.path !== path));
  await load();
}
