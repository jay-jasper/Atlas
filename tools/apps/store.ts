// 和两个本地程序说话：`appclean` 列应用、卸载、放回去；`updates` 查新版本，只在用户要查的时候运行。
import { copyText, program, type Running, say, setting, toast } from "atlas-sdk";
import { signal, Storage } from "nsh";
import type { App, Quiet, Update } from "./list";

export interface Item {
  path: string;
  /** 是什么，例如“设置”。 */
  what: string;
  /** 一定是它的、多半是它的、还有别人在用。 */
  sort: "own" | "maybe" | "shared";
  /** 凭什么说是它的。 */
  proof: string;
  /** 替不替用户勾上。 */
  sure: boolean;
  /** 里面可能有用户自己的东西，写的是什么。 */
  dear?: string;
  /** 没权限看的没有。 */
  size?: number;
  admin: boolean;
}
export interface Plan {
  items: Item[];
  /** 有没有用上 Homebrew 的公开清单。 */
  list: boolean;
  /** 有 `token` 就是 Homebrew 装的；只有 `why` 是查不清。 */
  brew?: { token?: string; why?: string; command: string };
}
/** 卸过的一次，废纸篓里还有东西的才在。 */
export interface Past {
  id: string;
  name: string;
  icon: string;
  at: number;
  all: number;
  left: number;
  size: number;
  /** 有的当时没量到大小。 */
  unknown: boolean;
}

const all = signal<App[] | null>(null);
const sized = signal(false);
const wrong = signal("");
const gone = signal<Past[]>([]);
/** 没读完是 `null`。 */
export const apps = () => all();
/** 全部量完了没有。 */
export const measured = () => sized();
export const trouble = () => wrong();
export const pasts = () => gone();
const readPasts = () => program.json<Past[]>("appclean", ["history"]).then((list) => void gone.set(list), (error: unknown) => console.warn(String(error)));

type Said = { apps?: App[]; path?: string; size?: number; icon?: string; done?: boolean };
let lister: Running | undefined;
let listing = 0;
/** 先出名字，大小和图标一个个来，攒一小会儿再一起放上去。 */
export async function load(): Promise<void> {
  const mine = ++listing;
  void readPasts();
  void lister?.stop();
  lister = undefined;
  let more = new Map<string, Partial<App>>();
  let later: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    later = undefined;
    if (mine !== listing) return;
    const now = more;
    more = new Map();
    all.update((list) => list && list.map((a) => (now.has(a.path) ? { ...a, ...now.get(a.path) } : a)));
  };
  const end = (problem = "") => {
    if (mine !== listing) return;
    if (later) clearTimeout(later);
    flush();
    if (all()) sized.set(true);
    wrong.set(all() ? "" : problem || say("程序中途停了", "The helper stopped early"));
  };
  // 画界面时就启动，`program` 听消息的耳朵会跟着窗口一起没了，再打开就收不到
  await Promise.resolve();
  if (mine !== listing) return;
  try {
    const one = await program.start<Said>("appclean", ["apps"], {
      message(m) {
        if (mine !== listing) return;
        if (m.apps) {
          const old = new Map((all() ?? []).map((a) => [a.path, a]));
          all.set(m.apps.map((a) => ({ ...a, size: old.get(a.path)?.size, icon: old.get(a.path)?.icon })));
          wrong.set("");
        } else if (m.path) {
          more.set(m.path, { ...more.get(m.path), ...(m.size === undefined ? {} : { size: m.size }), ...(m.icon ? { icon: m.icon } : {}) });
          later ??= setTimeout(flush, 120);
        } else if (m.done) end();
      },
      end: ({ err }) => end(err.trim()),
    });
    if (mine === listing) lister = one;
    else void one.stop();
  } catch (error) {
    end((error as Error).message);
  }
}
export const plan = (path: string) => program.json<Plan>("appclean", ["plan", path], { seconds: 120 });
/** 下载 Homebrew 的公开清单，约 2 MB，认残留更准。 */
export const getList = () => program.json("updates", ["casks"], { seconds: 90 });

const moving = signal(false);
export const busyMoving = () => moving();
/** 卸载的记录只有一份：上一件没做完就开始下一件，会互相盖掉。 */
async function alone<T>(work: () => Promise<T>): Promise<T> {
  if (moving()) throw new Error(say("上一件还没做完，等它好了再来", "Still working on the last one. Try again when it’s done"));
  moving.set(true);
  try {
    return await work();
  } finally {
    moving.set(false);
    void load();
  }
}
export interface Told { moved?: string; failed?: string; why?: string; asking?: boolean; done?: boolean; gone?: boolean }
/** `app` 是清单属于哪个应用；开着的话，只清数据也会先退出它。移一项说一项。返回应用是不是没了。 */
export const remove = (app: string, paths: string[], tell: (told: Told) => void) => alone(() => new Promise<boolean>((resolve, reject) => {
  let is = false;
  program.start<Told>("appclean", ["remove", app], {
    first: () => ({ paths }),
    message(told) {
      if (told.done) resolve((is = told.gone === true));
      else tell(told);
    },
    end: ({ err }) => (is ? resolve(is) : reject(new Error(err.trim() || say("中途停了。已经移走的都记着，能放回去", "It stopped partway. What was moved is on record and can be put back")))),
  }).catch(reject);
}));
export async function putBack(past: Past): Promise<void> {
  const { back, lost, taken, stuck } = await alone(() => program.json<{ back: number; lost: number; taken: number; stuck: number }>("appclean", ["restore", past.id], { seconds: 300 }));
  const bad = [
    lost ? say(`${lost} 项已经不在废纸篓里`, `${lost} are no longer in the Trash`) : "",
    taken ? say(`${taken} 项原来的位置已经有了新的，没有盖掉`, `${taken} stayed in the Trash because something new is in their place`) : "",
    stuck ? say(`${stuck} 项系统不让动`, `macOS blocked ${stuck}`) : "",
  ].filter(Boolean);
  toast(bad.length ? [back ? say(`放回了 ${back} 项`, `Put back ${back}`) : say("没有放回去", "Nothing was put back"), ...bad].join(say("；", ". ")) : say(`“${past.name}”都放回去了`, `“${past.name}” is back`), bad.length > 0);
}
/** 命令“撤销上次卸载”：放回最近的一次。 */
export async function undo(): Promise<void> {
  await readPasts();
  const last = pasts()[0];
  if (!last) throw new Error(say("废纸篓里没有能放回去的了", "Nothing left in the Trash to put back"));
  await putBack(last);
}

const found = signal<Record<string, Update>>({});
/** 查到哪了；没查过是 `null`。 */
const progress = signal<{ count: number; done: boolean; problem: string; at?: number } | null>(null);
export const updates = () => found();
export const checking = () => progress();
export const busyChecking = () => progress() !== null && !progress()!.done;
let helper: Running | undefined;
let turn = 0;
/** 一天以内查过的，直接拿来用。 */
export async function lastCheck(): Promise<void> {
  if (progress()) return;
  const mine = turn;
  const old = await program.json<{ at?: number; apps?: Update[] }>("updates", ["last"]).catch((error: unknown) => (console.warn(String(error)), {} as { at?: number; apps?: Update[] }));
  if (mine !== turn || progress() || !old.at || !old.apps) return;
  found.set(Object.fromEntries(old.apps.map((u) => [u.path, u])));
  progress.set({ count: old.apps.length, done: true, problem: "", at: old.at });
}
export async function check(): Promise<void> {
  const mine = ++turn;
  void helper?.stop();
  helper = undefined;
  found.set({});
  progress.set({ count: 0, done: false, problem: "" });
  const tell = (next: { count?: number; done?: boolean; problem?: string; at?: number }) => mine === turn && progress.update((now) => now && { ...now, ...next });
  await Promise.resolve();
  if (mine !== turn) return;
  try {
    const one = await program.start<{ app?: Update; count?: number; done?: boolean }>("updates", [], {
      message(m) {
        if (mine !== turn) return;
        if (m.app) found.update((now) => ({ ...now, [m.app!.path]: m.app! }));
        else tell(m.count !== undefined ? { count: m.count } : { done: true, at: Date.now() });
      },
      end: ({ err }) => tell(progress()?.done ? {} : { done: true, problem: err.trim() || say("查到一半停了", "The check stopped partway") }),
    });
    if (mine === turn) helper = one;
    else void one.stop();
  } catch (error) {
    tell({ done: true, problem: (error as Error).message });
  }
}
/** 窗口关了还没查完，就不查了；查完的留着。 */
export function stopChecking(): void {
  if (!busyChecking()) return;
  turn++;
  void helper?.stop();
  helper = undefined;
  found.set({});
  progress.set(null);
}

const KEY = "skipped";
const skipped = signal<Record<string, string>>({});
void Storage.getItem(KEY).then((text) => text && skipped.set(JSON.parse(text) as Record<string, string>)).catch((error: unknown) => console.warn(String(error)));
export const quiet = (): Quiet => ({ skipped: skipped(), ignored: (setting("ignore") as string[] | undefined) ?? [] });
/** 这一版不提醒；没写版本就是重新提醒。 */
export function skip(path: string, version?: string): void {
  const { [path]: _, ...rest } = skipped();
  skipped.set(version ? { ...rest, [path]: version } : rest);
  void Storage.setItem(KEY, JSON.stringify(skipped()));
}

/** 怎么更新它：带用户去能更新的地方，不替他装。 */
export function wayTo(update: Update): { title: string; symbol: string; run: () => unknown } | undefined {
  const { go, from, state, path } = update;
  if (go?.copy && state === "newer") return { title: say("复制更新命令", "Copy the update command"), symbol: "doc.on.doc", run: () => copyText(go.copy!) };
  if (go?.open) return { title: from === "App Store" ? say("在 App Store 里打开", "Open in the App Store") : say("打开它的网站", "Open its website"), symbol: "arrow.up.forward", run: () => program.run("updates", ["open", "open", go.open!]) };
  if (path.startsWith("brew:")) return undefined;
  return { title: state === "newer" ? say("打开它，让它自己更新", "Open it to update") : say("打开", "Open"), symbol: "arrow.up.forward.app", run: () => program.run("updates", ["open", "launch", path]) };
}
