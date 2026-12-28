import { Choices, closePanel, Field, Form, program, say, setChrome, tool } from "atlas-sdk";
import { resource } from "nsh";
import { helper } from "../shared/helper";
import { saved } from "../shared/saved";

const options = saved("options", { camera: "", round: true, size: 260 });
const mirror = helper("mirror");
function Setup() {
  setChrome({ search: false, title: say("手镜设置", "Mirror settings") });
  const all = resource(() => program.json<{ id: string; name: string }[]>("mirror", ["cameras"]));
  const change = async (next: Partial<ReturnType<typeof options>>) => {
    await options.set({ ...options(), ...next });
    if (mirror.on()) await mirror.send(options());
  };
  return (
    <Form>
      <Field label={say("摄像头", "Camera")} note={all() && !all()!.length ? say("没有找到摄像头", "No camera found") : undefined}>
        <Choices label={say("摄像头", "Camera")} value={options().camera} options={[{ value: "", title: say("系统默认", "System default") }, ...(all() ?? []).map((c) => ({ value: c.id, title: c.name }))]} onChange={(camera) => void change({ camera })} />
      </Field>
      <Field label={say("形状", "Shape")}>
        <Choices label={say("形状", "Shape")} value={options().round ? "round" : "wide"} options={[{ value: "round", title: say("圆的", "Round") }, { value: "wide", title: say("宽的", "Wide") }]} onChange={(v) => void change({ round: v === "round" })} />
      </Field>
      <Field label={say("大小", "Size")} note={say("滚轮改大小，双击换形状，右键或 Esc 关掉", "Scroll to resize, double-click to change shape, right-click or press Esc to close")}>
        <Choices label={say("大小", "Size")} value={String(options().size)} options={[["160", say("小", "Small")], ["260", say("中", "Medium")], ["420", say("大", "Large")]].map(([value, title]) => ({ value: value!, title: title! }))} onChange={(v) => void change({ size: Number(v) })} />
      </Field>
    </Form>
  );
}
tool({
  open: {
    async run() {
      if (mirror.on()) return mirror.stop();
      await options.ready;
      closePanel();
      await mirror.send(options());
    },
  },
  setup: { view: () => <Setup /> },
});
