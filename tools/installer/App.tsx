import { activity, apps, files, type ImageInside, type InstalledNow, List, notify, say, searchText, selection, setProblem, setting, toast, tool, why, working } from "atlas-sdk";
import { effect } from "nsh";
import { saved } from "../shared/saved";
import { appName, fromFile, fromOpened, isPlain, whyNot } from "./install";

type Kept = Omit<InstalledNow, "id"> & { at: number };
/** 最近装的 50 个。 */
const history = saved<Kept[]>("history", []);

const isImage = (path: string) => path.toLowerCase().endsWith(".dmg");
async function keep({ path, name, version, by, old }: InstalledNow): Promise<void> {
  await history.ready;
  await history.set([{ path, name, version, by, old, at: Date.now() }, ...history().filter((one) => one.path !== path)].slice(0, 50));
}
const made = (one: InstalledNow) => (one.old ? say(`${one.name} 已更新到 ${one.version}`, `${one.name} was updated to ${one.version}`) : say(`${one.name} 已安装`, `${one.name} is installed`));
const wishes = () => ({ bin: setting("bin") === true, open: setting("open") === true });

async function install(given: string[]): Promise<void> {
  const chosen = given.filter(isImage);
  if (!chosen.length) chosen.push(...((await selection.read().catch(() => ({ files: [] as string[] }))).files ?? []).filter(isImage));
  if (!chosen.length) chosen.push(...(await files.pick({ types: ["dmg"], many: true })));
  for (const path of chosen) {
    const name = path.split("/").at(-1)!;
    try {
      const done = await working(say(`正在安装 ${name}`, `Installing ${name}`), fromFile(path, wishes()));
      await keep(done);
      toast(made(done));
    } catch (error) {
      toast(whyNot(error), true);
    }
  }
}
/** 用户双击打开了一个安装包。 */
async function opened(image: ImageInside): Promise<void> {
  const name = appName(image.apps[0]!);
  activity.set({ id: "install", title: say(`正在安装 ${name}`, `Installing ${name}`), since: Date.now() });
  try {
    const done = await fromOpened(image, wishes()).finally(() => activity.end("install"));
    await keep(done);
    await notify({ id: "install", title: made(done), body: done.by ? say(`开发者：${done.by}`, `Developer: ${done.by}`) : undefined, command: "list" });
  } catch (error) {
    await notify({ id: "install", title: say("安装包需要你处理", "This disk image needs your attention"), body: whyNot(error) });
  }
}
function Recent() {
  const when = (at: number) => new Date(at).toLocaleString(say("zh-CN", "en-US"), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return (
    <List
      items={history().filter((one) => `${one.name} ${one.by}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(one) => one.path}
      title={(one) => one.name}
      detail={(one) => [one.old ? say(`${one.old} 更新到 ${one.version}`, `${one.old} to ${one.version}`) : one.version, one.by, when(one.at)].filter(Boolean).join("  ")}
      selectFirst={searchText().trim() !== ""}
      placeholder={say("搜索已安装的应用", "Search installed apps")}
      empty={searchText().trim() ? say("未找到应用", "No apps found") : say("还没有安装记录。双击 .dmg 安装包即可开始", "Nothing installed yet. Double-click a .dmg to get started")}
      actions={(one) => [
        { title: say("打开", "Open"), run: () => apps.open(one.path) },
        { title: say("在访达中显示", "Show in Finder"), shortcut: "mod+enter", run: () => files.reveal(one.path) },
      ]}
    />
  );
}

/** 听着的时候有。关掉再开，前一次的不再管。 */
let hearing: { stop: () => void } | undefined;
/** 一个一个装，几个一起双击也不会抢。 */
let line: Promise<void> = Promise.resolve();
function hear(): void {
  let over = false;
  let stop = () => {};
  const mine = { stop: () => { over = true; stop(); } };
  hearing = mine;
  // 能力程序连着崩了两次就听不到了：写在工具卡上，过一分钟再试
  const lost = (reason: string) => {
    if (over) return;
    setProblem(say(`无法检测你打开的安装包：${reason}`, `Can’t detect the disk images you open: ${reason}`));
    setTimeout(() => { if (hearing === mine) hear(); }, 60_000);
  };
  apps.onImage((image) => {
    if (!over && isPlain(image)) line = line.then(() => opened(image)).catch((error: unknown) => console.warn(String(error)));
  }, (code) => lost(why(code))).then((end) => {
    stop = end;
    if (over) return end();
    setProblem(null);
  }, (error: Error & { code?: string }) => {
    // 用户没答应就不再问；到权限页打开以后，工具会重新开始
    if (error.code === "denied") return setProblem(error.message);
    lost(error.message);
  });
}
tool({ install: { run: (input) => install(input.files ?? []) }, list: { view: () => <Recent /> } }, () => {
  effect(() => {
    const on = setting("auto") !== false;
    if (on === (hearing !== undefined)) return;
    if (on) return hear();
    hearing!.stop();
    hearing = undefined;
    setProblem(null);
  });
});
