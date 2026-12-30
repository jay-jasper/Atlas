// 直接做的那些：锁屏、睡眠、退出应用……命令和窗口里的按钮用同一份，做不回来的先问一声。
import { ask, program, say, setting, toast } from "atlas-sdk";

const go = <T,>(what: string, ...more: string[]) => program.json<T>("syscmd", [what, ...more], { seconds: 600 });
/** 做之前问一声。关掉也算不做。 */
export const sure = async (text: string, yes: string) => (await ask(text, [yes, say("取消", "Cancel")])) === 0;

/** `key` 认得准是哪一个，`id` 是应用的编号。 */
export interface Open { key: string; id: string; name: string; icon: string }
export const openApps = () => go<Open[]>("apps");
/** 全部退出时留着哪些。 */
export const kept = () => setting<string[] | undefined>("keep") ?? [];
const list = (names: string[]) => names.join(say("、", ", "));
/** 请它们退出。返回还没退的，多半在等用户存东西。 */
export async function quit(all: Open[]): Promise<string[]> {
  const stuck = await go<string[]>("quit", ...all.map((one) => one.key));
  if (stuck.length) toast(say(`${list(stuck)} 还没退出，可能在等你保存`, `${list(stuck)} hasn’t quit yet. It may be waiting for you to save`), true);
  return stuck;
}

/** `with` 是同一块盘上的别的分区，推一个就一起推了。 */
export interface Disk { path: string; name: string; size: number; free: number; icon: string; with: string[] }
export const openDisks = () => go<Disk[]>("disks");
/** 推不出来的：为什么，谁占着。有 `key` 的能请它退出。 */
export interface Stuck { name: string; why: string; by: { name: string; key?: string }[] }
/** 不写推哪块就是全部。 */
export const pushOut = (...paths: string[]) => go<{ done: string[]; failed: Stuck[] }>("eject", ...paths);
export const whyStuck = ({ name, why, by }: Stuck) => {
  const some = by.slice(0, 3).map((one) => say(`“${one.name}”`, one.name));
  const who = some.join(say("和", " and ")) + (by.length > 3 ? say(`等 ${by.length} 个程序`, ` and ${by.length - 3} more`) : "");
  return by.length ? say(`“${name}”推不出来，${who}正在用它`, `Couldn’t eject “${name}”. ${who} ${by.length > 1 ? "are" : "is"} using it`) : say(`“${name}”推不出来，查不到谁在用它。系统说：${why}`, `Couldn’t eject “${name}”, and there’s no telling what’s using it. macOS says: ${why}`);
};

export const deeds = {
  lock: () => go("lock"),
  sleep: () => go("sleep"),
  "display-off": () => go("display-off"),
  screensaver: () => go("screensaver"),
  "hide-others": () => go("hide-others"),
  async "empty-trash"() {
    const count = await go<number>("trash-count");
    if (!count) return toast(say("废纸篓是空的", "The Trash is already empty"));
    if (!(await sure(say(`永久删除废纸篓里的 ${count} 项？删了找不回来`, `Permanently delete ${count} items in the Trash? You can’t undo this`), say("清空", "Empty Trash")))) return;
    await go("empty-trash");
    toast(say(`已清空，删了 ${count} 项`, `Emptied. ${count} items deleted`));
  },
  async eject() {
    const { done, failed } = await pushOut();
    if (failed.length) return toast(failed.map(whyStuck).join(say("。", ". ")), true);
    toast(done.length ? say(`已推出 ${list(done)}`, `Ejected ${list(done)}`) : say("没有能推出的磁盘", "No disks to eject"));
  },
  async "quit-all"() {
    const all = await openApps();
    const apps = all.filter((one) => !kept().includes(one.id));
    if (!apps.length) return toast(all.length ? say("开着的都是你要留的", "Everything open is on your keep list") : say("没有打开的应用", "No apps are open"));
    const names = apps.map((one) => one.name);
    const some = names.length > 6 ? `${list(names.slice(0, 6))}${say("等", " and more")}` : list(names);
    const rest = all.length - apps.length;
    const stay = rest ? say(`。留着 ${rest} 个`, `. Keeping ${rest}`) : "";
    if (!(await sure(say(`退出 ${apps.length} 个应用？${some}${stay}`, `Quit ${apps.length} apps? ${some}${stay}`), say("全部退出", "Quit all")))) return;
    await quit(apps);
  },
  "log-out": async () => (await sure(say("退出登录？没保存的内容，应用会自己问你", "Log out? Apps will ask about unsaved work"), say("退出登录", "Log out"))) && go("log-out"),
  restart: async () => (await sure(say("重新启动这台电脑？", "Restart this Mac?"), say("重新启动", "Restart"))) && go("restart"),
  "shut-down": async () => (await sure(say("关掉这台电脑？", "Shut down this Mac?"), say("关机", "Shut down"))) && go("shut-down"),
};
export type Deed = keyof typeof deeds;
