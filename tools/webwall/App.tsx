import { Button, Choices, colors, Field, files, Form, menuBar, openCommand, overlay, perform, say, setChrome, setProblem, TextField, toast, Toggle, tool } from "atlas-sdk";
import { effect, signal, Text, View } from "nsh";
import { displays } from "nsh/desktop";
import { nameOf } from "../shared/files";
import { saved } from "../shared/saved";
import { barNow, type Item, menuOf, type Options, withRecent } from "./bar";

const options = saved<Options>("options", { on: false, battery: true, items: {} });
/** 最近用过的，菜单栏图标的右键菜单里能直接换。 */
const recent = saved<Item[]>("recent", []);
const trouble = signal<string | null>(null);
function tell(text: string | null): void {
  trouble.set(text);
  setProblem(text);
}
let close: (() => void) | undefined;
/** 只说出错了，不说是哪块屏的：两种都有时，不猜是网页还是视频。 */
const wrong = (items: Item[], why: string) =>
  items.every((item) => item.kind === "web") ? say(`无法打开网页：${why}`, `Couldn’t open the page: ${why}`)
  : items.every((item) => item.kind === "video") ? say(`无法播放视频：${why}`, `Couldn’t play the video: ${why}`)
  : say(`无法显示壁纸：${why}`, `Couldn’t show the wallpaper: ${why}`);
/** 照现在的设置铺。一次只铺一遍，后来的等前面的。 */
let turn = Promise.resolve();
const lay = () => (turn = turn.catch(() => {}).then(async () => {
  const { on, battery, items } = options();
  const old = close;
  close = undefined;
  tell(null);
  if (on && Object.keys(items).length) {
    close = await overlay.wall((screen) => {
      const item = items[screen.id] ?? items.all;
      return item ? (item.kind === "web" ? { url: item.address } : { path: item.address }) : null;
    }, { battery, onProblem: (why) => tell(why && wrong(Object.values(items), why)) }, (why) => { close = undefined; tell(why || say("壁纸已停止", "The wallpaper stopped")); });
  }
  old?.();
}));
const change = async (next: Partial<Options>) => {
  await options.set({ ...options(), ...next });
  await lay();
};
async function use(where: string, item: Item): Promise<void> {
  await change({ on: true, items: { ...options().items, [where]: item } });
  await recent.set(withRecent(recent(), item));
}
async function toggle(): Promise<void> {
  await options.ready;
  if (!Object.keys(options().items).length) return openCommand("setup");
  await change({ on: !options().on });
}
function Setup() {
  setChrome({ search: false, title: say("网页壁纸", "Web wallpaper") });
  const where = signal("all");
  const item = () => options().items[where()];
  const address = signal("");
  const remove = () => {
    const { [where()]: _, ...rest } = options().items;
    return change({ on: true, items: rest });
  };
  const useWeb = () => {
    const text = address().trim();
    const url = /^https?:\/\//.test(text) ? text : `https://${text}`;
    try {
      new URL(url);
    } catch {
      return toast(say("网址无效", "That address isn’t valid"), true);
    }
    void perform(() => use(where(), { kind: "web", address: url }));
  };
  const useVideo = async () => {
    const [path] = await files.pick({ types: ["mp4", "mov", "m4v"] });
    if (path) await use(where(), { kind: "video", address: path });
  };
  return (
    <Form>
      <Toggle label={say("显示网页壁纸", "Show web wallpaper")} value={options().on} onChange={(on) => void perform(() => change({ on }))} />
      <If when={displays().length > 1}>
        <Field label={say("屏幕", "Display")}>
          <Choices label={say("屏幕", "Display")} value={where()} options={[{ value: "all", title: say("所有屏幕", "All displays") }, ...displays().map((s) => ({ value: s.id, title: s.name }))]} onChange={(v) => where.set(v)} />
        </Field>
      </If>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, color: colors().text }}>{item() ? (item()!.kind === "web" ? item()!.address : nameOf(item()!.address)) : say("尚未设置", "Nothing set yet")}</Text>
        <If when={item()}><Button title={say("移除", "Remove")} onPress={() => void perform(remove)} /></If>
      </View>
      <TextField testID="address" label={say("网址", "Web address")} value={address()} onChange={(v) => address.set(v)} placeholder="https://" />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button title={say("使用此网页", "Use this page")} onPress={useWeb} />
        <Button title={say("选择视频…", "Choose a video…")} onPress={() => void perform(useVideo)} />
      </View>
      <Toggle label={say("使用电池时暂停", "Pause on battery")} note={say("被窗口完全遮住时始终暂停", "It always pauses when windows cover it completely")} value={options().battery} onChange={(battery) => void perform(() => change({ battery }))} />
    </Form>
  );
}
menuBar.onItem(async (id) => {
  await Promise.all([options.ready, recent.ready]);
  const item = recent().find((one) => `use ${one.address}` === id);
  if (item) await use("all", item);
});
tool({ setup: { view: () => <Setup /> }, toggle: { run: toggle } }, () => {
  void perform(async () => { await options.ready; if (options().on) await lay(); });
  void Promise.all([options.ready, recent.ready]).then(() => {
    effect(() => { if (menuBar.on()) menuBar.set(barNow(options(), trouble())); });
    effect(() => { if (menuBar.on()) menuBar.menu(menuOf(options(), recent())); });
  });
});
