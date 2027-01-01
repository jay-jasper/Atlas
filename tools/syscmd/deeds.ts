// 直接做的那些：锁屏、睡眠、退出应用……命令和窗口里的按钮用同一份，做不回来的先问一声。
import { apps, ask, say, setting, type StuckVolume, system, toast, working } from "atlas-sdk";

/** 做之前问一声。关掉也算不做。 */
export const sure = async (text: string, yes: string) => (await ask(text, [yes, say("取消", "Cancel")])) === 0;

/** `key` 认得准是哪一个：进程号会给别的程序重用，加上应用的编号。 */
export interface Open { key: string; pid: number; id: string; name: string; icon: string }
export const openApps = async (): Promise<Open[]> => (await apps.running({ icons: 64, mayQuit: true })).map(({ pid, id, name, icon = "" }) => ({ key: `${pid}/${id}`, pid, id, name, icon }));
/** 全部退出时留着哪些。 */
export const kept = () => setting<string[] | undefined>("keep") ?? [];
const list = (names: string[]) => names.join(say("、", ", "));
/** 请它们退出。返回还没退的，多半在等用户存东西。 */
export async function quit(all: Pick<Open, "pid" | "id">[]): Promise<string[]> {
  const stuck = (await working(say("正在等待应用退出", "Waiting for apps to quit"), apps.quit(all))).map((one) => one.name);
  if (stuck.length) toast(say(`${list(stuck)} 尚未退出，可能在等待你保存`, `Still open: ${list(stuck)}. There may be unsaved work.`), true);
  return stuck;
}

/** 推不出来的一块：为什么，谁占着。 */
export const whyStuck = ({ name, why, late, by }: StuckVolume) => {
  if (late) return say(`等待一分钟后，“${name}”仍未推出`, `“${name}” still hasn’t ejected after a minute`);
  const some = by.slice(0, 3).map((one) => say(`“${one.name}”`, one.name));
  const who = some.join(say("和", " and ")) + (by.length > 3 ? say(`等 ${by.length} 个程序`, ` and ${by.length - 3} more`) : "");
  return by.length ? say(`无法推出“${name}”，${who}正在使用`, `Couldn’t eject “${name}”. ${who} ${by.length > 1 ? "are" : "is"} using it.`) : say(`无法推出“${name}”，也无法确定正在使用它的程序。系统提示：${why}`, `Couldn’t eject “${name}” or find out what’s using it. macOS says: ${why}`);
};

export const deeds = {
  lock: system.power.lock,
  sleep: system.power.sleep,
  "display-off": system.power.displayOff,
  screensaver: system.power.screenSaver,
  "hide-others": apps.hideOthers,
  async "empty-trash"() {
    const count = await system.trashCount();
    if (!count) return toast(say("废纸篓是空的", "The Trash is already empty"));
    if (!(await sure(say(`永久删除废纸篓里的 ${count} 项？删除后无法恢复。`, `Permanently delete ${count} ${count === 1 ? "item" : "items"} in the Trash? You can’t undo this.`), say("清空", "Empty Trash")))) return;
    await working(say("正在清空废纸篓", "Emptying the Trash"), system.emptyTrash());
    toast(say(`已清空，删除了 ${count} 项`, `Emptied. ${count} ${count === 1 ? "item" : "items"} deleted.`));
  },
  async eject() {
    const { done, failed } = await working(say("正在推出磁盘", "Ejecting disks"), system.eject());
    if (failed.length) return toast(failed.map(whyStuck).join(say("。", ". ")), true);
    toast(done.length ? say(`已推出 ${list(done)}`, `Ejected ${list(done)}`) : say("没有可推出的磁盘", "No disks to eject"));
  },
  async "quit-all"() {
    const all = await openApps();
    const some = all.filter((one) => !kept().includes(one.id));
    if (!some.length) return toast(all.length ? say("已打开的应用都在保留列表中", "Everything open is on your keep list") : say("没有打开的应用", "No apps are open"));
    const names = some.map((one) => one.name);
    const listed = names.length > 6 ? `${list(names.slice(0, 6))}${say("等", " and more")}` : list(names);
    const rest = all.length - some.length;
    const stay = rest ? say(`。保留 ${rest} 个`, `. Keeping ${rest}`) : "";
    if (!(await sure(say(`退出 ${some.length} 个应用？${listed}${stay}`, `Quit ${some.length} ${some.length === 1 ? "app" : "apps"}? ${listed}${stay}`), say("全部退出", "Quit all")))) return;
    await quit(some);
  },
  "log-out": async () => (await sure(say("退出登录？如有未保存的内容，应用会提示你。", "Log out? Apps will ask you about unsaved work."), say("退出登录", "Log out"))) && system.power.logOut(),
  restart: async () => (await sure(say("重新启动这台 Mac？", "Restart this Mac?"), say("重新启动", "Restart"))) && system.power.restart(),
  "shut-down": async () => (await sure(say("关闭这台 Mac？", "Shut down this Mac?"), say("关机", "Shut down"))) && system.power.shutDown(),
};
export type Deed = keyof typeof deeds;
