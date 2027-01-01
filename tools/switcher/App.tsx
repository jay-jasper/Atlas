// 窗口切换器：按住 ⌥ 按 Tab 换窗口，鼠标停在程序坞图标上看它的窗口。都由 Atlas 画，关着就不运行，这里只给设置。
import { accent, closePanel, List, look, openWindow, page, type PanelSkin, type Showing, saveSetting, say, searchText, setting, type SomeWindow, toast, tool, windows } from "atlas-sdk";
import { effect, Image, platform, signal, untracked } from "nsh";
import { shown } from "../shared/shown";
import { Setup } from "./Setup";

/** Windows 上只有换窗口：任务栏自带预览，按住 Win 打 L 会锁屏，也没有“开着却没有窗口”这回事。 */
const windowsPC = platform.os === "windows";
const ignored = () => setting<string[] | undefined>("ignore") ?? [];
const away = () => setting("away") !== false;
const bare = () => !windowsPC && setting("bare") !== false;
/** 真的那一排用的颜色，和这个工具的窗口是同一套。 */
const skin = (): PanelSkin => ({ panel: page().water, text: page().text, sub: page().sub, selected: page().selected, accent: accent(), dark: look().dark });

/** 开着才运行，设置变了就换，关了就停。 */
function follow<T>(open: (now: T, ended: (code?: string) => void) => Promise<Showing<T>>, on: () => boolean, options: () => T): void {
  const one = shown(open);
  effect(() => {
    const next = on() ? options() : null;
    untracked(() => void (next ? one.show(next) : one.stop()).catch((error: unknown) => console.warn(String(error))));
  });
}

function Windows() {
  const all = signal<SomeWindow[] | null>(null);
  /** 没列出来和没有找到是两回事。 */
  const failed = signal("");
  const load = async () => {
    try {
      all.set(await windows.all({ away: away(), bare: bare(), ignore: ignored() }));
      failed.set("");
    } catch (error) {
      failed.set(error instanceof Error ? error.message : String(error));
      all.set([]);
    }
  };
  void load();
  const where = (w: SomeWindow) => ({ here: "", hidden: say("，已隐藏", ", hidden"), minimized: say("，已最小化", ", minimized"), away: say("，在其他桌面", ", on another desktop"), full: say("，全屏", ", full screen"), empty: "" })[w.spot];
  return (
    <List<SomeWindow>
      items={(all() ?? []).filter((w) => w.find.includes(searchText().trim().toLowerCase()))}
      loading={all() === null}
      id={(w) => String(w.id)}
      title={(w) => w.title || w.name}
      detail={(w) => (w.spot === "empty" ? say("没有窗口", "No windows") : `${w.name}${where(w)}`)}
      icon={(w) => <Image src={w.icon} style={{ width: 24, height: 24 }} />}
      selectFirst={searchText() !== ""}
      placeholder={say("查找窗口，中文名支持拼音", "Find window")}
      empty={all() === null ? "" : failed() ? say(`无法列出窗口：${failed()}`, `Couldn’t list windows: ${failed()}`) : away() ? say("没有找到", "Nothing found") : say("没有找到。其他桌面的窗口未列出，可在设置里打开。", "Nothing found. Windows on other desktops aren’t included. You can turn them on in settings.")}
      actions={(w) => [
        { title: w.spot === "empty" ? say("打开", "Open") : say("切换", "Switch"), run: async () => { closePanel(); await windows.go(w.id); } },
        // 别的桌面上的，应用不报给别人，关不了；没有窗口的没得关
        ...(w.spot === "away" || w.spot === "full" || w.spot === "empty" ? [] : [{ title: say("关闭", "Close"), shortcut: "mod+backspace", run: async () => { await windows.close(w.id); setTimeout(() => void load(), 300); } }]),
      ]}
    />
  );
}

async function toggleDock(): Promise<void> {
  const on = setting("dock") !== true;
  await saveSetting("dock", on);
  toast(on ? say("程序坞预览已打开，将鼠标停在图标上即可查看", "Dock previews are on. Rest the pointer on an icon to see its windows.") : say("程序坞预览已关闭", "Dock previews are off"));
}

tool({
  setup: { window: { title: () => say("窗口切换器", "Window switcher"), width: 1040, height: 720, minWidth: 860, minHeight: 520, view: () => <Setup /> } },
  windows: { view: () => <Windows /> },
  dock: { run: toggleDock },
}, () => {
  follow(windows.switcher, () => setting("on") !== false, () => ({ key: windowsPC ? "alt" : setting<"alt" | "cmd">("key") ?? "alt", ignore: ignored(), yield: setting<string[] | undefined>("yield") ?? [], away: away(), bare: bare(), point: setting("point") !== false, skin: skin() }));
  if (!windowsPC) follow(windows.dock, () => setting("dock") === true || setting("again") === true, () => ({ peek: setting("dock") === true, again: setting("again") === true, ignore: ignored(), away: away(), skin: skin() }));
}, undefined, () => openWindow("setup"));
