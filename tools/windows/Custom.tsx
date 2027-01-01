// 自己定大小和位置：马上放过去，或者存成命令。
import { Button, Choices, colors, commands, Field, Form, type Rect, say, setChrome, TextField, toast, windows } from "atlas-sdk";
import { effect, signal, Storage, Text, View } from "nsh";
import { previewOf, type Saved } from "./moves";

const all = signal<Saved[]>([]);
let loaded = false;
export async function loadSaved(): Promise<void> {
  if (loaded) return;
  try {
    all.set(JSON.parse((await Storage.getItem("saved")) ?? "[]") as Saved[]);
  } catch {
    all.set([]);
  }
  loaded = true;
}
const store = (next: Saved[]) => {
  all.set(next);
  return Storage.setItem("saved", JSON.stringify(next));
};
export const allSaved = () => all();
export const savedById = (id: string) => all().find((s) => s.id === id);
/** 存成命令，编号相同就换掉。Atlas 没答应是 `false`。 */
export async function keep(saved: Saved, area: Rect): Promise<boolean> {
  if (!(await commands.save({ id: saved.id, title: saved.title, icon: "assets/custom.svg", keywords: ["自定义位置", "custom"], preview: { frame: previewOf(saved, area) } }))) return false;
  await store(savedById(saved.id) ? all().map((s) => (s.id === saved.id ? saved : s)) : [...all(), saved]);
  return true;
}
/** 命令没删掉就不从这里拿走，不然它还在搜索里，却不知道该放哪。 */
export async function forget(id: string): Promise<boolean> {
  if (!(await commands.delete(id))) return false;
  await store(all().filter((s) => s.id !== id));
  return true;
}

type Unit = "percent" | "points";
type Side = "0" | "0.5" | "1";

/** 表里填的变成一个位置；填得不对返回说明。 */
export function read(unit: Unit, values: string[], sides: [Side, Side]): Omit<Extract<Saved, { frame: unknown }>, "id" | "title"> | Omit<Extract<Saved, { size: unknown }>, "id" | "title"> | string {
  const n = values.map((v) => (v.trim() === "" ? NaN : Number(v.trim().replace(/%$/, ""))));
  const [x, y, w, h] = n as [number, number, number, number];
  if (!(w > 0 && h > 0)) return say("宽和高必须大于 0", "Width and height must be numbers above 0");
  if (unit === "points") {
    if (w > 20000 || h > 20000) return say("数值过大", "The value is too large");
    return { size: [Math.round(w), Math.round(h)], align: [Number(sides[0]), Number(sides[1])] };
  }
  if (!(x >= 0 && y >= 0 && x + w <= 100 && y + h <= 100)) return say("总和不能超过 100%", "The total can’t exceed 100%");
  return { frame: [x / 100, y / 100, w / 100, h / 100] };
}

export function Custom(props: { place: (saved: Saved) => Promise<void> }) {
  const unit = signal<Unit>("points");
  const title = signal("");
  const [x, y, w, h] = [signal("0"), signal("0"), signal("1280"), signal("720")];
  const across = signal<Side>("0.5");
  const down = signal<Side>("0.5");
  void loadSaved();

  const current = (): Saved | null => {
    const found = read(unit(), [x(), y(), w(), h()], [across(), down()]);
    if (typeof found === "string") {
      toast(found, true);
      return null;
    }
    return { id: `custom-${Date.now().toString(36)}`, title: title().trim(), ...found };
  };
  const go = async () => {
    const saved = current();
    if (saved) await props.place(saved);
  };
  const save = async () => {
    const saved = current();
    if (!saved) return;
    if (!saved.title) return toast(say("请先输入名称", "Enter a name first"), true);
    const front = await windows.front().catch(() => null);
    const area: Rect = front?.screens[front.screen]?.area ?? [0, 0, 1920, 1080];
    if (!(await keep(saved, area))) return toast(say("未能保存，最多可保存 100 条", "Couldn’t save. The limit is 100"), true);
    title.set("");
    toast(say(`已存为命令“${saved.title}”，可以搜索或设置快捷键`, `Saved “${saved.title}”. You can search for it or give it a shortcut`));
  };
  const remove = async (saved: Saved) => {
    if (!(await forget(saved.id))) toast(say("未能删除，请重试", "Couldn’t delete it. Try again"), true);
  };
  effect(() => setChrome({
    title: say("自定义位置", "Custom position"), search: false,
    actions: [{ title: say("放置窗口", "Place window"), run: go }, { title: say("存为命令", "Save as command"), shortcut: "mod+s", run: save }],
  }));
  const switchTo = (next: Unit) => {
    if (next === unit()) return;
    unit.set(next);
    w.set(next === "points" ? "1280" : "60");
    h.set(next === "points" ? "720" : "60");
    x.set(next === "points" ? "0" : "20");
    y.set(next === "points" ? "0" : "20");
  };
  const about = (saved: Saved) => ("size" in saved ? `${saved.size[0]} × ${saved.size[1]}` : `${saved.frame.slice(2).map((n) => `${Math.round(n * 100)}%`).join(" × ")}`);
  const sign = () => (unit() === "points" ? say("点", "points") : "%");
  return (
    <Form>
      <Choices label={say("单位", "Unit")} value={unit()} onChange={switchTo} options={[{ value: "points", title: say("准确大小", "Exact size") }, { value: "percent", title: say("屏幕的比例", "Share of the screen") }]} />
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={{ flex: 1 }}><TextField label={say(`宽（${sign()}）`, `Width (${sign()})`)} value={w()} onChange={(v) => w.set(v)} autoFocus testID="width" /></View>
        <View style={{ flex: 1 }}><TextField label={say(`高（${sign()}）`, `Height (${sign()})`)} value={h()} onChange={(v) => h.set(v)} testID="height" /></View>
      </View>
      <If when={unit() === "percent"} else={
        <View style={{ flexDirection: "row", gap: 24 }}>
          <Field label={say("水平位置", "Horizontal")}>
            <Choices label={say("水平位置", "Horizontal")} value={across()} onChange={(v) => across.set(v)} options={[{ value: "0", title: say("靠左", "Left") }, { value: "0.5", title: say("居中", "Center") }, { value: "1", title: say("靠右", "Right") }]} />
          </Field>
          <Field label={say("垂直位置", "Vertical")}>
            <Choices label={say("垂直位置", "Vertical")} value={down()} onChange={(v) => down.set(v)} options={[{ value: "0", title: say("靠上", "Top") }, { value: "0.5", title: say("居中", "Center") }, { value: "1", title: say("靠下", "Bottom") }]} />
          </Field>
        </View>
      }>
        <View style={{ flexDirection: "row", gap: 12 }}>
          <View style={{ flex: 1 }}><TextField label={say("距左边缘（%）", "From the left (%)")} value={x()} onChange={(v) => x.set(v)} testID="x" /></View>
          <View style={{ flex: 1 }}><TextField label={say("距上边缘（%）", "From the top (%)")} value={y()} onChange={(v) => y.set(v)} testID="y" /></View>
        </View>
      </If>
      <TextField label={say("名称", "Name")} note={say("存为命令时使用", "Used when you save it as a command")} value={title()} onChange={(v) => title.set(v)} testID="title" />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button title={say("放置窗口", "Place window")} onPress={() => void go()} />
        <Button title={say("存为命令", "Save as command")} onPress={() => void save()} />
      </View>
      <Each of={all()} key={(s) => s.id}>
        {(saved) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Text style={{ flex: 1, numberOfLines: 1, fontSize: 15, color: colors().text }}>{saved().title}</Text>
            <Text style={{ fontSize: 13, color: colors().sub }}>{about(saved())}</Text>
            <Button title={say(`删除“${saved().title}”`, `Delete “${saved().title}”`)} onPress={() => void remove(saved())} />
          </View>
        )}
      </Each>
    </Form>
  );
}
