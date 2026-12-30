// 窗口切换器：按住 ⌥ 按 Tab 换窗口，鼠标停在程序坞图标上看它的窗口。各有一个本地程序，关着就不运行。
import { accent, closePanel, List, look, openWindow, page, program, type Running, saveSetting, say, searchText, setting, toast, tool } from "atlas-sdk";
import { effect, Image, signal } from "nsh";
import { saved } from "../shared/saved";
import { learn, type Habits } from "./habits";
import { Setup } from "./Setup";

const ignored = () => setting<string[] | undefined>("ignore") ?? [];
const away = () => setting("away") !== false;
const bare = () => setting("bare") !== false;
/** 打过什么字、选了哪个应用。只存字和应用编号，不存窗口标题。 */
const habits = saved<Habits>("habits", {});
/** 真的那一排用的颜色，和这个工具的窗口是同一套。 */
const skin = () => ({ panel: page().water, text: page().text, sub: page().sub, selected: page().selected, accent: accent(), dark: look().dark });

/** 开着才运行，设置变了就告诉它，关了就停。一件一件做，连着点开关也不会乱。 */
function follow(name: string, on: () => boolean, options: () => Record<string, unknown>): void {
  let helper: Running | undefined;
  let last: Promise<unknown> = Promise.resolve();
  let message: Record<string, unknown> = {};
  effect(() => {
    const wanted = on();
    message = { on: true, ignore: ignored(), away: away(), skin: skin(), ...options() };
    last = last.then(async () => {
      if (!wanted) {
        await helper?.stop();
        helper = undefined;
        return;
      }
      helper ??= await program.start<{ ready?: boolean; learn?: string; app?: string }>(name, ["stay"], {
        // 它意外退出、重新启动以后什么都不知道，要再说一遍
        message: (m) => {
          if (m.ready) void helper?.send(message);
          if (m.learn && m.app) void habits.set(learn(habits(), m.learn, m.app)).catch((error: unknown) => console.warn(String(error)));
        },
        end: () => { helper = undefined; },
        keep: true,
      });
      await helper.send(message);
    }).catch((error: unknown) => console.warn(String(error)));
  });
}

interface Open {
  id: number;
  title: string;
  app: string;
  icon: string;
  spot: "here" | "hidden" | "minimized" | "away" | "full" | "empty";
  /** 原文、全拼、首字母。 */
  find: string;
}
function Windows() {
  const all = signal<Open[] | null>(null);
  /** 没列出来和没有找到是两回事。 */
  const failed = signal("");
  const load = async () => {
    try {
      all.set(await program.json<Open[]>("switcher", ["windows", ...(away() ? [] : ["--here"]), ...(bare() ? [] : ["--windows"]), ...ignored()], { seconds: 10 }));
      failed.set("");
    } catch (error) {
      failed.set(error instanceof Error ? error.message : String(error));
      all.set([]);
    }
  };
  void load();
  const where = (w: Open) => ({ here: "", hidden: say("，已隐藏", ", hidden"), minimized: say("，已最小化", ", minimized"), away: say("，在别的桌面", ", on another desktop"), full: say("，全屏", ", full screen"), empty: "" })[w.spot];
  const raise = (one: Open, more: string[] = []) => program.json("switcher", ["raise", String(one.id), ...more], { seconds: 10 });
  return (
    <List<Open>
      items={(all() ?? []).filter((w) => w.find.includes(searchText().trim().toLowerCase()))}
      loading={all() === null}
      id={(w) => String(w.id)}
      title={(w) => w.title || w.app}
      detail={(w) => (w.spot === "empty" ? say("没有窗口", "No windows") : `${w.app}${where(w)}`)}
      icon={(w) => <Image src={w.icon} style={{ width: 24, height: 24 }} />}
      selectFirst={searchText() !== ""}
      placeholder={say("找一个窗口，中文名可以打拼音", "Find a window")}
      empty={all() === null ? "" : failed() ? say(`列不出窗口：${failed()}`, `Couldn’t list windows: ${failed()}`) : away() ? say("没有找到", "Nothing found") : say("没有找到。别的桌面上的没有列，在设置里打开", "Nothing found. Windows on other desktops are left out; turn them on in settings")}
      actions={(w) => [
        { title: w.spot === "empty" ? say("打开它", "Open it") : say("切过去", "Switch to it"), run: async () => { closePanel(); await raise(w); } },
        // 别的桌面上的，应用不报给别人，关不了；没有窗口的没得关
        ...(w.spot === "away" || w.spot === "full" || w.spot === "empty" ? [] : [{ title: say("关掉它", "Close it"), shortcut: "mod+backspace", run: async () => { await raise(w, ["close"]); setTimeout(() => void load(), 300); } }]),
      ]}
    />
  );
}

async function toggleDock(): Promise<void> {
  const on = setting("dock") !== true;
  await saveSetting("dock", on);
  toast(on ? say("程序坞预览开了，把鼠标停在图标上看看", "Dock previews are on. Rest the pointer on an icon") : say("程序坞预览关了", "Dock previews are off"));
}

tool({
  setup: { window: { title: () => say("窗口切换器", "Window switcher"), width: 1040, height: 720, minWidth: 860, minHeight: 520, view: () => <Setup /> } },
  windows: { view: () => <Windows /> },
  dock: { run: toggleDock },
}, () => {
  follow("switcher", () => setting("on") !== false, () => ({ key: setting("key") ?? "alt", point: setting("point") !== false, bare: bare(), yield: setting<string[] | undefined>("yield") ?? [], habits: habits() }));
  follow("dockpeek", () => setting("dock") === true || setting("again") === true, () => ({ peek: setting("dock") === true, again: setting("again") === true }));
}, undefined, () => openWindow("setup"));
