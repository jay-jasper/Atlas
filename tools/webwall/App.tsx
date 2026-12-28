import { Button, Choices, colors, Field, files, Form, program, say, setChrome, TextField, toast, Toggle, tool } from "atlas-sdk";
import { resource, signal, Text, View } from "nsh";
import { nameOf } from "../shared/files";
import { live } from "../shared/live";

interface Item {
  kind: "web" | "video";
  address: string;
}
const wall = live("webwall", { on: false as boolean, battery: true as boolean, items: {} as Record<string, Item> });
function Setup() {
  setChrome({ search: false, title: say("网页壁纸", "Web wallpaper") });
  const screens = resource(() => program.json<{ id: string; name: string }[]>("webwall", ["screens"]));
  const where = signal("all");
  const item = () => wall.now().items[where()];
  const address = signal("");
  const set = (next: Item | null) => {
    const { [where()]: _, ...rest } = wall.now().items;
    return wall.change({ on: true, items: next ? { ...rest, [where()]: next } : rest });
  };
  const useWeb = () => {
    const text = address().trim();
    const url = /^https?:\/\//.test(text) ? text : `https://${text}`;
    try {
      new URL(url);
    } catch {
      return toast(say("网址写得不对", "That address isn’t valid"), true);
    }
    void set({ kind: "web", address: url });
  };
  const useVideo = async () => {
    const [path] = await files.pick({ types: ["mp4", "mov", "m4v"] });
    if (path) await set({ kind: "video", address: path });
  };
  return (
    <Form>
      <Toggle label={say("开着", "On")} value={wall.now().on} onChange={(on) => wall.change({ on })} />
      <If when={(screens()?.length ?? 0) > 1}>
        <Field label={say("哪块屏幕", "Which display")}>
          <Choices label={say("哪块屏幕", "Which display")} value={where()} options={[{ value: "all", title: say("所有屏幕", "All displays") }, ...(screens() ?? []).map((s) => ({ value: s.id, title: s.name }))]} onChange={(v) => where.set(v)} />
        </Field>
      </If>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, color: colors().text }}>{item() ? (item()!.kind === "web" ? item()!.address : nameOf(item()!.address)) : say("还没有设", "Nothing set yet")}</Text>
        <If when={item()}><Button title={say("去掉", "Remove")} onPress={() => void set(null)} /></If>
      </View>
      <TextField testID="address" label={say("网址", "Web address")} value={address()} onChange={(v) => address.set(v)} placeholder="https://" />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button title={say("用这个网页", "Use this page")} onPress={useWeb} />
        <Button title={say("选一个视频", "Choose a video")} onPress={() => void useVideo()} />
      </View>
      <Toggle label={say("用电池时停下来", "Pause on battery")} note={say("被窗口完全盖住时总会停", "It always pauses when a window covers it")} value={wall.now().battery} onChange={(battery) => wall.change({ battery })} />
    </Form>
  );
}
tool({ setup: { view: () => <Setup /> } }, () => void wall.start());
