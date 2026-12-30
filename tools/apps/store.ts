// 和两个本地程序说话：`appclean` 列应用、卸载、撤销；`updates` 查新版本，只在用户要查的时候运行。
import { copyText, program, type Running, say, toast } from "atlas-sdk";
import { signal } from "nsh";
import type { App, Update } from "./list";

export interface Item {
  path: string;
  why: string;
  /** 认得准。不准的默认不勾。 */
  sure: boolean;
  size: number;
  admin: boolean;
}

const all = signal<App[] | null>(null);
const undoable = signal(false);
const wrong = signal("");
/** 没读完是 `null`。 */
export const apps = () => all();
export const canUndo = () => undoable();
export const trouble = () => wrong();
export async function load(): Promise<void> {
  program.json<boolean>("appclean", ["canundo"]).then((yes) => undoable.set(yes), (error: unknown) => console.warn(String(error)));
  try {
    all.set(await program.json<App[]>("appclean", ["apps"], { seconds: 60 }));
    wrong.set("");
  } catch (error) {
    wrong.set((error as Error).message);
  }
}
export const plan = (path: string) => program.json<Item[]>("appclean", ["plan", path], { seconds: 60 });
const moving = signal(false);
export const busyMoving = () => moving();
/** 撤销的记录只有一份：上一件没做完就开始下一件，会把它盖掉。 */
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
/** `app` 是清单属于哪个应用；开着的话，只清数据也会先退出它。 */
export async function remove(app: string, paths: string[]): Promise<{ moved: string[]; failed: string[]; gone: boolean }> {
  return alone(() => program.json("appclean", ["remove", app], { input: JSON.stringify(paths), seconds: 300 }));
}
export async function undo(): Promise<void> {
  const done = await alone(() => program.json<{ back: number; failed: string[] }>("appclean", ["undo"], { seconds: 300 }));
  toast(done.failed.length ? say(`放回 ${done.back} 项，${done.failed.length} 项已经不在废纸篓里`, `Put back ${done.back}. ${done.failed.length} are no longer in the Trash`) : say("都放回去了", "Everything is back"), done.failed.length > 0);
}

const found = signal<Record<string, Update>>({});
/** 查到哪了；没查过是 `null`。 */
const progress = signal<{ count: number; done: boolean; problem: string } | null>(null);
export const updates = () => found();
export const checking = () => progress();
let helper: Running | undefined;
let turn = 0;
export async function check(): Promise<void> {
  const mine = ++turn;
  void helper?.stop();
  helper = undefined;
  found.set({});
  progress.set({ count: 0, done: false, problem: "" });
  const tell = (next: { count?: number; done?: boolean; problem?: string }) => mine === turn && progress.update((now) => now && { ...now, ...next });
  try {
    const one = await program.start<{ app?: Update; count?: number; done?: boolean }>("updates", [], {
      message(m) {
        if (mine !== turn) return;
        if (m.app) found.update((now) => ({ ...now, [m.app!.path]: m.app! }));
        else tell(m.count !== undefined ? { count: m.count } : { done: true });
      },
      end: ({ err }) => tell({ done: true, problem: err.trim() }),
    });
    if (mine === turn) helper = one;
    else void one.stop();
  } catch (error) {
    tell({ done: true, problem: (error as Error).message });
  }
}
/** 窗口关了还没查完，就不查了；查完的留着。 */
export function stopChecking(): void {
  if (!progress() || progress()!.done) return;
  turn++;
  void helper?.stop();
  helper = undefined;
  found.set({});
  progress.set(null);
}

/** 怎么更新它：带用户去能更新的地方，不替他装。 */
export function wayTo(update: Update): { title: string; symbol: string; run: () => unknown } | undefined {
  const { go, from, newer, path } = update;
  if (go?.copy) return { title: say("复制更新命令", "Copy the update command"), symbol: "doc.on.doc", run: () => copyText(go.copy!) };
  if (go?.open) return { title: from === "App Store" ? say("在 App Store 里打开", "Open in the App Store") : say("打开它的网站", "Open its website"), symbol: "arrow.up.forward", run: () => program.run("updates", ["open", "open", go.open!]) };
  if (path.startsWith("brew:")) return undefined;
  return { title: newer ? say("打开它，让它自己更新", "Open it to update") : say("打开", "Open"), symbol: "arrow.up.forward.app", run: () => program.run("updates", ["open", "launch", path]) };
}
