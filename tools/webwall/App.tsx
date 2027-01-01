import { Button, Choices, colors, Field, files, Form, overlay, perform, say, setChrome, setProblem, TextField, toast, Toggle, tool } from "atlas-sdk";
import { signal, Text, View } from "nsh";
import { displays } from "nsh/desktop";
import { nameOf } from "../shared/files";
import { saved } from "../shared/saved";

interface Item {
  kind: "web" | "video";
  address: string;
}
interface Options {
  on: boolean;
  battery: boolean;
  /** 编号是哪块屏，`all` 是没单独设的那些。 */
  items: Record<string, Item>;
}
const options = saved<Options>("options", { on: false, battery: true, items: {} });
let close: (() => void) | undefined;
/** 只说出错了，不说是哪块屏的：两种都有时，不猜是网页还是视频。 */
const wrong = (items: Item[], why: string) =>
  items.every((item) => item.kind === "web") ? say(`网页打不开：${why}`, `Couldn’t open the page: ${why}`)
  : items.every((item) => item.kind === "video") ? say(`视频放不了：${why}`, `Couldn’t play the video: ${why}`)
  : say(`壁纸没放出来：${why}`, `Couldn’t show the wallpaper: ${why}`);
/** 照现在的设置铺。一次只铺一遍，后来的等前面的。 */
let turn = Promise.resolve();
const lay = () => (turn = turn.catch(() => {}).then(async () => {
  const { on, battery, items } = options();
  const old = close;
  close = undefined;
  setProblem(null);
  if (on && Object.keys(items).length) {
    close = await overlay.wall((screen) => {
      const item = items[screen.id] ?? items.all;
      return item ? (item.kind === "web" ? { url: item.address } : { path: item.address }) : null;
    }, { battery, onProblem: (why) => setProblem(why && wrong(Object.values(items), why)) }, (why) => { close = undefined; setProblem(why || say("停了", "Stopped")); });
  }
  old?.();
}));
const change = async (next: Partial<Options>) => {
  await options.set({ ...options(), ...next });
  await lay();
};
function Setup() {
  setChrome({ search: false, title: say("网页壁纸", "Web wallpaper") });
  const where = signal("all");
  const item = () => options().items[where()];
  const address = signal("");
  const set = (next: Item | null) => {
    const { [where()]: _, ...rest } = options().items;
    return change({ on: true, items: next ? { ...rest, [where()]: next } : rest });
  };
  const useWeb = () => {
    const text = address().trim();
    const url = /^https?:\/\//.test(text) ? text : `https://${text}`;
    try {
      new URL(url);
    } catch {
      return toast(say("网址写得不对", "That address isn’t valid"), true);
    }
    void perform(() => set({ kind: "web", address: url }));
  };
  const useVideo = async () => {
    const [path] = await files.pick({ types: ["mp4", "mov", "m4v"] });
    if (path) await set({ kind: "video", address: path });
  };
  return (
    <Form>
      <Toggle label={say("开着", "On")} value={options().on} onChange={(on) => void perform(() => change({ on }))} />
      <If when={displays().length > 1}>
        <Field label={say("哪块屏幕", "Which display")}>
          <Choices label={say("哪块屏幕", "Which display")} value={where()} options={[{ value: "all", title: say("所有屏幕", "All displays") }, ...displays().map((s) => ({ value: s.id, title: s.name }))]} onChange={(v) => where.set(v)} />
        </Field>
      </If>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, color: colors().text }}>{item() ? (item()!.kind === "web" ? item()!.address : nameOf(item()!.address)) : say("还没有设", "Nothing set yet")}</Text>
        <If when={item()}><Button title={say("去掉", "Remove")} onPress={() => void perform(() => set(null))} /></If>
      </View>
      <TextField testID="address" label={say("网址", "Web address")} value={address()} onChange={(v) => address.set(v)} placeholder="https://" />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button title={say("用这个网页", "Use this page")} onPress={useWeb} />
        <Button title={say("选一个视频", "Choose a video")} onPress={() => void perform(useVideo)} />
      </View>
      <Toggle label={say("用电池时停下来", "Pause on battery")} note={say("被窗口完全盖住时总会停", "It always pauses when a window covers it")} value={options().battery} onChange={(battery) => void perform(() => change({ battery }))} />
    </Form>
  );
}
tool({ setup: { view: () => <Setup /> } }, () => void perform(async () => { await options.ready; if (options().on) await lay(); }));
