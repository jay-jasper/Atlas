import { ask, program, say, toast, tool } from "atlas-sdk";

const go = <T,>(what: string) => program.json<T>("syscmd", [what], { seconds: 60 });
const plain = (what: string) => ({ run: () => go(what) });
/** 做之前问一声。关掉也算不做。 */
const sure = async (text: string, yes: string) => (await ask(text, [yes, say("取消", "Cancel")])) === 0;

tool({
  lock: plain("lock"),
  sleep: plain("sleep"),
  "display-off": plain("display-off"),
  screensaver: plain("screensaver"),
  "hide-others": plain("hide-others"),
  "empty-trash": {
    async run() {
      const count = await go<number>("trash-count");
      if (!count) return toast(say("废纸篓是空的", "The Trash is already empty"));
      if (!(await sure(say(`永久删除废纸篓里的 ${count} 项？删了找不回来`, `Permanently delete ${count} items in the Trash? You can’t undo this`), say("清空", "Empty Trash")))) return;
      await go("empty-trash");
      toast(say(`已清空，删了 ${count} 项`, `Emptied. ${count} items deleted`));
    },
  },
  eject: {
    async run() {
      const { done, failed } = await go<{ done: string[]; failed: string[] }>("eject");
      if (failed.length) return toast(say(`推不出 ${failed.join("、")}`, `Couldn’t eject ${failed.join(", ")}`), true);
      toast(done.length ? say(`已推出 ${done.join("、")}`, `Ejected ${done.join(", ")}`) : say("没有能推出的磁盘", "No disks to eject"));
    },
  },
  "quit-all": {
    async run() {
      const apps = await go<string[]>("apps");
      if (!apps.length) return toast(say("没有打开的应用", "No apps are open"));
      const names = apps.length > 6 ? `${apps.slice(0, 6).join(say("、", ", "))}${say("等", " and more")}` : apps.join(say("、", ", "));
      if (!(await sure(say(`退出 ${apps.length} 个应用？${names}`, `Quit ${apps.length} apps? ${names}`), say("全部退出", "Quit all")))) return;
      const stuck = await go<string[]>("quit-all");
      if (stuck.length) toast(say(`${stuck.join("、")} 没有退出`, `${stuck.join(", ")} didn’t quit`), true);
    },
  },
  "log-out": { run: async () => (await sure(say("退出登录？没保存的内容，应用会自己问你", "Log out? Apps will ask about unsaved work"), say("退出登录", "Log out"))) && go("log-out") },
  restart: { run: async () => (await sure(say("重新启动这台电脑？", "Restart this Mac?"), say("重新启动", "Restart"))) && go("restart") },
  "shut-down": { run: async () => (await sure(say("关掉这台电脑？", "Shut down this Mac?"), say("关机", "Shut down"))) && go("shut-down") },
});
