import { Choices, closePanel, colors, Field, Form, List, program, say, searchText, setChrome, Toggle, tool } from "atlas-sdk";
import { Image, signal, Text } from "nsh";
import { live } from "../shared/live";

const switcher = live("switcher", { on: true as boolean, key: "alt" });
interface Open {
  id: number;
  title: string;
  app: string;
  icon: string;
  minimized: boolean;
}
function Windows() {
  const all = signal<Open[] | null>(null);
  const load = async () => all.set(await program.json<Open[]>("switcher", ["windows"], { seconds: 10 }));
  void load().catch((error: unknown) => { console.warn(String(error)); all.set([]); });
  const raise = (one: Open, more: string[] = []) => program.json("switcher", ["raise", String(one.id), ...more], { seconds: 10 });
  return (
    <List<Open>
      items={(all() ?? []).filter((w) => `${w.title} ${w.app}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={all() === null}
      id={(w) => String(w.id)}
      title={(w) => w.title || w.app}
      detail={(w) => (w.minimized ? say(`${w.app}，已最小化`, `${w.app}, minimized`) : w.app)}
      icon={(w) => <Image src={w.icon} style={{ width: 24, height: 24 }} />}
      selectFirst={searchText() !== ""}
      placeholder={say("找一个窗口", "Find a window")}
      empty={all() === null ? "" : say("没有找到。别的桌面上的窗口系统不给看", "Nothing found. macOS doesn’t show windows on other desktops")}
      actions={(w) => [
        { title: say("切过去", "Switch to it"), run: async () => { closePanel(); await raise(w); } },
        { title: say("关掉它", "Close it"), shortcut: "mod+backspace", run: async () => { await raise(w, ["close"]); setTimeout(() => void load(), 300); } },
      ]}
    />
  );
}
function Setup() {
  setChrome({ search: false, title: say("窗口切换器", "Window switcher") });
  return (
    <Form>
      <Toggle label={say("开着", "On")} value={switcher.now().on} onChange={(on) => switcher.change({ on })} />
      <Field label={say("用哪个键", "Shortcut")}>
        <Choices label={say("用哪个键", "Shortcut")} value={switcher.now().key} options={[{ value: "alt", title: "⌥ Tab" }, { value: "cmd", title: say("⌘ Tab，代替系统的", "⌘ Tab, replacing the system’s") }]} onChange={(key) => void switcher.change({ key })} />
      </Field>
      <Text style={{ fontSize: 13, lineHeight: 21, color: colors().sub }}>
        {say("按住不放，每按一次 Tab 往后一个，松手就切过去。\n加 ⇧ 往前，W 关掉窗口，Esc 取消。把 Tab 换成 ` 只看当前应用的窗口。\n给了录屏权限才有小图，没给就显示图标和标题。",
          "Keep holding, press Tab to move on, and let go to switch.\nAdd ⇧ to go back, W closes the window, Esc cancels. Use ` instead of Tab for just the current app’s windows.\nThumbnails need the screen recording permission. Without it you see icons and titles.")}
      </Text>
    </Form>
  );
}
tool({ setup: { view: () => <Setup /> }, windows: { view: () => <Windows /> } }, () => void switcher.start());
