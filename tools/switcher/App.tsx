// 窗口切换器：按住 ⌥ 按 Tab 换窗口，鼠标停在程序坞图标上看它的窗口。各有一个本地程序，关着就不运行。
import { closePanel, List, openWindow, program, type Running, saveSetting, say, searchText, setting, toast, tool } from "atlas-sdk";
import { effect, Image, signal } from "nsh";
import { Setup } from "./Setup";

const ignored = () => setting<string[] | undefined>("ignore") ?? [];

/** 开着才运行，设置变了就告诉它，关了就停。一件一件做，连着点开关也不会乱。 */
function follow(name: string, on: () => boolean, options: () => Record<string, unknown>): void {
  let helper: Running | undefined;
  let last: Promise<unknown> = Promise.resolve();
  let message: Record<string, unknown> = {};
  effect(() => {
    const wanted = on();
    message = { on: true, ignore: ignored(), ...options() };
    last = last.then(async () => {
      if (!wanted) {
        await helper?.stop();
        helper = undefined;
        return;
      }
      helper ??= await program.start<{ ready?: boolean }>(name, ["stay"], {
        // 它意外退出、重新启动以后什么都不知道，要再说一遍
        message: (m) => void (m.ready && helper?.send(message)),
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
  minimized: boolean;
  /** 原文、全拼、首字母。 */
  find: string;
}
function Windows() {
  const all = signal<Open[] | null>(null);
  const load = async () => all.set(await program.json<Open[]>("switcher", ["windows", ...ignored()], { seconds: 10 }));
  void load().catch((error: unknown) => { console.warn(String(error)); all.set([]); });
  const raise = (one: Open, more: string[] = []) => program.json("switcher", ["raise", String(one.id), ...more], { seconds: 10 });
  return (
    <List<Open>
      items={(all() ?? []).filter((w) => w.find.includes(searchText().trim().toLowerCase()))}
      loading={all() === null}
      id={(w) => String(w.id)}
      title={(w) => w.title || w.app}
      detail={(w) => (w.minimized ? say(`${w.app}，已最小化`, `${w.app}, minimized`) : w.app)}
      icon={(w) => <Image src={w.icon} style={{ width: 24, height: 24 }} />}
      selectFirst={searchText() !== ""}
      placeholder={say("找一个窗口，中文名可以打拼音", "Find a window")}
      empty={all() === null ? "" : say("没有找到。别的桌面上的窗口系统不给看", "Nothing found. macOS doesn’t show windows on other desktops")}
      actions={(w) => [
        { title: say("切过去", "Switch to it"), run: async () => { closePanel(); await raise(w); } },
        { title: say("关掉它", "Close it"), shortcut: "mod+backspace", run: async () => { await raise(w, ["close"]); setTimeout(() => void load(), 300); } },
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
  follow("switcher", () => setting("on") !== false, () => ({ key: setting("key") ?? "alt" }));
  follow("dockpeek", () => setting("dock") === true, () => ({}));
}, undefined, () => openWindow("setup"));
