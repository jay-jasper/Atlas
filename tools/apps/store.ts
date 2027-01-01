// 找 Atlas 要的：装了哪些、卸载和放回去、有没有新版本。查新版本要联网，只在用户要查的时候做。
import { type AppUpdate, apps as mac, AtlasError, copyText, type Job, openLink, type Removed, type Removing, say, setting, shell, toast } from "atlas-sdk";
import { signal, Storage } from "nsh";
import { saved } from "../shared/saved";
import { type App, isLoose, type Quiet, type Update } from "./list";
import { windows } from "./words";

const all = signal<App[] | null>(null);
const sized = signal(false);
const wrong = signal("");
const gone = signal<Removed[]>([]);
/** 没读完是 `null`。 */
export const apps = () => all();
/** 全部量完了没有。 */
export const measured = () => sized();
export const trouble = () => wrong();
export const pasts = () => gone();
const readPasts = async () => mac.removed().then((list) => void gone.set(list), (error: unknown) => console.warn(String(error)));

let sizing: Job<void> | undefined;
let listing = 0;
/** 先出名字，大小和图标一批批来。 */
export async function load(): Promise<void> {
  const mine = ++listing;
  void readPasts();
  sizing?.stop();
  sizing = undefined;
  try {
    const list = await mac.installed();
    if (mine !== listing) return;
    const old = new Map((all() ?? []).map((a) => [a.path, a]));
    all.set(list.map((a) => ({ ...a, size: old.get(a.path)?.size, icon: old.get(a.path)?.icon })));
    wrong.set("");
    sizing = mac.details(list.map((a) => a.path), { icon: 56, size: true }, (some) => {
      if (mine !== listing) return;
      const more = new Map<string, Partial<App>>();
      for (const { path, ...one } of some) more.set(path, { ...more.get(path), ...one });
      all.update((now) => now && now.map((a) => (more.has(a.path) ? { ...a, ...more.get(a.path) } : a)));
    });
    await sizing;
  } catch (error) {
    if (mine === listing && !all()) wrong.set((error as Error).message);
  }
  if (mine === listing && all()) sized.set(true);
}
/** 右边那张大图标。 */
export async function bigIcon(path: string): Promise<string> {
  let icon = "";
  await mac.details([path], { icon: 128 }, (some) => (icon = some[0]?.icon ?? ""));
  return icon;
}

const moving = signal(false);
export const busyMoving = () => moving();
/** 一件没做完，不开始下一件：列表和“放回去”说的才是同一件事。 */
async function alone<T>(work: () => Promise<T>): Promise<T> {
  if (moving()) throw new Error(say("上一项操作尚未完成，请稍后再试", "The last operation is still running. Try again when it’s done"));
  moving.set(true);
  try {
    return await work();
  } finally {
    moving.set(false);
    void load();
  }
}
let began = 0;
/** 刚卸的这一次能放回去的。Windows 上可能什么都没留下，不能拿上一次的来充数。 */
export const justNow = (): Removed | undefined => (!windows || (pasts()[0]?.at ?? 0) >= began ? pasts()[0] : undefined);
/** `app` 是清单属于哪个应用；开着的话，只清数据也会先退出它。移一项说一项。返回应用是不是没了。 */
export const remove = (app: string, paths: string[], tell: (told: Removing) => void) => alone(() => ((began = Date.now()), mac.remove(app, paths, tell)).catch((error: unknown) => {
  const half = error instanceof AtlasError && error.detail === "restarted";
  throw half ? new Error(say("操作中断。已移动的项目有记录，可以放回原处。", "It stopped partway. Anything already moved can be put back.")) : error;
}));
export async function putBack(past: Removed): Promise<void> {
  const { back, lost, taken, stuck } = await alone(() => mac.putBack(past.id));
  const bad = [
    lost ? say(`${lost} 项已不在废纸篓中`, `${lost} no longer in the Trash`) : "",
    taken ? say(`${taken} 项的原位置已有同名项目，未覆盖`, windows ? `${taken} not put back because something new is in the original place` : `${taken} kept in the Trash because something new is in the original place`) : "",
    stuck ? say(`${stuck} 项被系统阻止`, `macOS blocked ${stuck}`) : "",
  ].filter(Boolean);
  toast(bad.length ? [back ? say(`已放回 ${back} 项`, `Put back ${back}`) : say("未能放回原处", "Nothing was put back"), ...bad].join(say("；", ". ")) : windows ? say(`“${past.name}”的文件和设置已放回原处`, `Files and settings from “${past.name}” were put back`) : say(`“${past.name}”已放回原处`, `“${past.name}” was put back`), bad.length > 0);
}
/** 命令“撤销上次卸载”，Windows 上是“放回上次移除的文件和设置”：放回最近的一次。 */
export async function undo(): Promise<void> {
  await readPasts();
  const last = pasts()[0];
  if (!last) throw new Error(windows ? say("没有可以放回的文件和设置", "No files or settings to put back") : say("废纸篓中没有可以放回的应用", "No apps in the Trash to put back"));
  await putBack(last);
}

const DAY = 86_400_000;
const found = signal<Record<string, Update>>({});
/** 查到哪了；没查过是 `null`。 */
const progress = signal<{ count: number; done: boolean; problem: string; at?: number } | null>(null);
export const updates = () => found();
export const checking = () => progress();
export const busyChecking = () => progress() !== null && !progress()!.done;
/** 上次查到的，和每个应用上次是谁签的名。 */
const last = saved<{ at: number; apps: Update[] }>("updates", { at: 0, apps: [] });
const makers = saved<Record<string, string>>("makers", {});
let working: Job<unknown>[] = [];
let turn = 0;
const halt = () => working.splice(0).forEach((job) => job.stop());
/** 一天以内查过的，直接拿来用。 */
export async function lastCheck(): Promise<void> {
  if (progress()) return;
  const mine = turn;
  const old = await last.ready.then(last, (error: unknown) => (console.warn(String(error)), { at: 0, apps: [] }));
  if (mine !== turn || progress() || Date.now() - old.at > DAY) return;
  found.set(Object.fromEntries(old.apps.map((u) => [u.path, u])));
  progress.set({ count: old.apps.length, done: true, problem: "", at: old.at });
}
/** 用 Homebrew 装的命令行程序。只问，不让它更新自己；问不成就当没有。 */
async function outdated(): Promise<Update[]> {
  const asked = shell.run("outdated", {}, { env: { HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_ANALYTICS: "1" }, seconds: 120 });
  working.push(asked);
  try {
    const { formulae } = JSON.parse((await asked).out) as { formulae: { name: string; pinned?: boolean; installed_versions?: string[]; current_version?: string }[] };
    return formulae.filter((one) => !one.pinned).map((one) => ({
      path: `brew:${one.name}`, name: one.name, version: one.installed_versions?.at(-1) ?? "", state: "newer", found: one.current_version, from: "brew", go: { copy: `brew upgrade ${one.name}` },
    }));
  } catch (error) {
    console.warn(String(error));
    return [];
  }
}
export async function check(): Promise<void> {
  const mine = ++turn;
  halt();
  found.set({});
  progress.set({ count: 0, done: false, problem: "" });
  const tell = (next: { count?: number; done?: boolean; problem?: string; at?: number }) => mine === turn && progress.update((now) => now && { ...now, ...next });
  const add = (some: Update[]) => mine === turn && found.update((now) => ({ ...now, ...Object.fromEntries(some.map((u) => [u.path, u])) }));
  try {
    // 读不到就不比签名，也不盖掉以前记的
    const known = await makers.ready.then(makers, () => undefined);
    if (mine !== turn) return;
    const seen: Record<string, string> = { ...known };
    let brewing: Promise<unknown> | undefined;
    const asking = mac.updates({
      start({ count, brew }) {
        tell({ count });
        if (brew && mine === turn) brewing = outdated().then(add);
      },
      found: (some: AppUpdate[]) => add(some.map(({ id: own, team = "", ...one }) => {
        // Windows 上编号只是程序的文件名，两个应用可能一样
        const id = windows ? one.path : own;
        const signer = Boolean(known?.[id]) && known![id] !== team;
        seen[id] = team;
        return signer ? { ...one, signer } : one;
      })),
    });
    working.push(asking);
    await asking;
    await brewing;
    if (mine !== turn) return;
    const at = Date.now();
    tell({ done: true, at });
    if (known) await makers.set(seen);
    // 一个都没问成（多半没有网），留着上次的
    const answers = Object.values(found());
    if (answers.some((u) => u.state !== "failed" && u.state !== "none")) await last.set({ at, apps: answers });
  } catch (error) {
    tell({ done: true, problem: (error as Error).message });
  }
}
/** 窗口关了还没查完，就不查了；查完的留着。 */
export function stopChecking(): void {
  if (!busyChecking()) return;
  turn++;
  halt();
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

/** Windows 上只认编号。 */
export const openApp = (path: string, id?: string) => mac.open((windows && id) || path);
/** 怎么更新它：带用户去能更新的地方，不替他装。`id` 是应用的编号，Windows 上靠它打开。 */
export function wayTo(update: Update, id?: string): { title: string; symbol: string; run: () => unknown } | undefined {
  const { go, from, state, path } = update;
  if (go?.copy && state === "newer") return { title: say("复制更新命令", "Copy update command"), symbol: "doc.on.doc", run: () => copyText(go.copy!) };
  if (go?.open) return { title: from === "store" ? (windows ? say("在微软商店中打开", "Open in Microsoft Store") : say("在 App Store 里打开", "Open in the App Store")) : say("打开官方网站", "Open its website"), symbol: "arrow.up.forward", run: () => openLink(go.open!) };
  if (isLoose(path)) return undefined;
  return { title: state === "newer" ? say("打开应用以更新", "Open app to update") : say("打开", "Open"), symbol: "arrow.up.forward.app", run: () => openApp(path, id) };
}
