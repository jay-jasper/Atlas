import { activity, files, List, notify, program, type Running, say, searchText, selection, setting, toast, tool, working } from "atlas-sdk";
import { effect } from "nsh";
import { saved } from "../shared/saved";

interface Done {
  path: string;
  name: string;
  version: string;
  /** 签名的开发者。 */
  by: string;
  /** 换掉的是哪个版本；头一次装是空的。 */
  old: string;
}
type Kept = Done & { at: number };
/** 最近装的 50 个。 */
const history = saved<Kept[]>("history", []);

const isImage = (path: string) => path.toLowerCase().endsWith(".dmg");
async function keep(done: Done): Promise<void> {
  await history.ready;
  await history.set([{ ...done, at: Date.now() }, ...history().filter((one) => one.path !== done.path)].slice(0, 50));
}
const made = (one: Done) => (one.old ? say(`${one.name} 更新到 ${one.version} 了`, `${one.name} is now ${one.version}`) : say(`${one.name} 装好了`, `${one.name} is installed`));

async function install(given: string[]): Promise<void> {
  const chosen = given.filter(isImage);
  if (!chosen.length) chosen.push(...((await selection.read().catch(() => ({ files: [] as string[] }))).files ?? []).filter(isImage));
  if (!chosen.length) chosen.push(...(await files.pick({ types: ["dmg"], many: true })));
  const options = [setting("bin") === true ? "bin" : "", setting("open") === true ? "open" : ""].filter(Boolean);
  for (const path of chosen) {
    const name = path.split("/").at(-1)!;
    try {
      const done = await working(say(`正在装 ${name}`, `Installing ${name}`), program.json<Done>("installer", ["install", path, ...options], { seconds: 900 }));
      await keep(done);
      toast(made(done));
    } catch (error) {
      toast((error as Error).message, true);
    }
  }
}
function Recent() {
  const when = (at: number) => new Date(at).toLocaleString(say("zh-CN", "en-US"), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return (
    <List
      items={history().filter((one) => `${one.name} ${one.by}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(one) => one.path}
      title={(one) => one.name}
      detail={(one) => [one.old ? say(`${one.old} 换成 ${one.version}`, `${one.old} to ${one.version}`) : one.version, one.by, when(one.at)].filter(Boolean).join("  ")}
      selectFirst={searchText().trim() !== ""}
      placeholder={say("找装过的应用", "Find an app you installed")}
      empty={searchText().trim() ? say("没有找到", "Nothing found") : say("还没有装过。双击一个 .dmg 安装包试试", "Nothing installed yet. Double-click a .dmg to try it")}
      actions={(one) => [
        { title: say("打开", "Open"), run: () => program.json("installer", ["open", one.path]) },
        { title: say("在访达里显示", "Show in Finder"), shortcut: "mod+enter", run: () => program.json("installer", ["reveal", one.path]) },
      ]}
    />
  );
}
tool({ install: { run: (input) => install(input.files ?? []) }, list: { view: () => <Recent /> } }, () => {
  let helper: Promise<Running> | undefined;
  let options = {};
  effect(() => {
    options = { bin: setting("bin") === true, open: setting("open") === true };
    const on = setting("auto") !== false;
    if (!on) {
      void helper?.then((one) => one.stop());
      helper = undefined;
      return;
    }
    helper ??= program.start<{ doing?: string; done?: Done; stopped?: string }>("installer", ["stay"], {
      async message({ doing, done, stopped }) {
        if (doing) return activity.set({ id: "install", title: say(`正在装 ${doing}`, `Installing ${doing}`), since: Date.now() });
        activity.end("install");
        if (done) {
          await keep(done);
          await notify({ id: "install", title: made(done), body: done.by ? say(`开发者：${done.by}`, `Developer: ${done.by}`) : undefined, command: "list" });
        } else if (stopped) await notify({ id: "install", title: say("安装包要你看一下", "This disk image needs you"), body: stopped });
      },
      keep: true,
      first: () => options,
    });
    void helper.then((one) => one.send(options));
  });
});
