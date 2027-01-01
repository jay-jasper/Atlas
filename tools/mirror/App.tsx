import { camera, type CameraLook, Choices, closePanel, Field, Form, say, setChrome, tool } from "atlas-sdk";
import { resource } from "nsh";
import { saved } from "../shared/saved";
import { shown } from "../shared/shown";

const options = saved("options", { camera: "", round: true, size: 260 });
const mirror = shown<CameraLook>(camera.show);
function Setup() {
  setChrome({ search: false, title: say("手镜设置", "Mirror settings") });
  const all = resource(() => camera.list());
  const change = async (next: Partial<ReturnType<typeof options>>) => {
    await options.set({ ...options(), ...next });
    if (mirror.on()) await mirror.show(options());
  };
  return (
    <Form>
      <Field label={say("摄像头", "Camera")} note={all() && !all()!.length ? say("没有找到摄像头", "No camera found") : undefined}>
        <Choices label={say("摄像头", "Camera")} value={options().camera} options={[{ value: "", title: say("系统默认", "System default") }, ...(all() ?? []).map((c) => ({ value: c.id, title: c.name }))]} onChange={(camera) => void change({ camera })} />
      </Field>
      <Field label={say("形状", "Shape")}>
        <Choices label={say("形状", "Shape")} value={options().round ? "round" : "wide"} options={[{ value: "round", title: say("圆形", "Circle") }, { value: "wide", title: say("宽幅", "Wide") }]} onChange={(v) => void change({ round: v === "round" })} />
      </Field>
      <Field label={say("大小", "Size")} note={say("滚动滚轮调整大小，双击切换形状，点击右键或按 Esc 关闭", "Scroll to resize, double-click to change shape, right-click or press Esc to close")}>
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
      await mirror.show(options());
    },
  },
  setup: { view: () => <Setup /> },
});
