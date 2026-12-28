import { ask, List, notify, program, say, setChrome, setting, tool, widget } from "atlas-sdk";
import { effect, signal } from "nsh";
import { saved } from "../shared/saved";

interface Device {
  name: string;
  /** 左、右、盒各多少；普通设备只有一个，名字是空的。 */
  parts: Record<string, number>[];
  charging: boolean;
}
interface Seen extends Device {
  at: number;
}
const seen = saved<Seen[]>("seen", []);
const problem = signal("");
const loading = signal(false);
const told = new Set<string>();
/** 半小时没有新消息就算旧的。 */
const old = (d: Seen) => Date.now() - d.at > 30 * 60_000;
const least = (d: Device) => Math.min(...d.parts.filter((p) => !Object.keys(p).some((k) => k === "盒" || k === "Case")).flatMap((p) => Object.values(p)), 100);
const levels = (d: Device) => d.parts.map((p) => Object.entries(p).map(([k, v]) => `${k ? `${k} ` : ""}${v}%`).join("")).join("  ");
const ago = (at: number) => {
  const m = Math.round((Date.now() - at) / 60_000);
  return m < 1 ? say("刚刚", "now") : m < 60 ? say(`${m} 分钟前`, `${m} min ago`) : m < 1440 ? say(`${Math.round(m / 60)} 小时前`, `${Math.round(m / 60)} h ago`) : say(`${Math.round(m / 1440)} 天前`, `${Math.round(m / 1440)} d ago`);
};
async function read(): Promise<void> {
  loading.set(true);
  try {
    await seen.ready;
    const now = (await program.json<Device[]>("btbattery", [], { seconds: 30 })).map((d) => ({ ...d, at: Date.now() }));
    await seen.set([...now, ...seen().filter((s) => !now.some((d) => d.name === s.name))]);
    problem.set("");
    const low = Number(setting("low") ?? 20);
    for (const d of now) {
      const left = least(d);
      if (left > low + 10 || d.charging) told.delete(d.name);
      else if (left <= low && low > 0 && !told.has(d.name)) {
        told.add(d.name);
        void notify({ id: d.name, title: say(`${d.name} 电量低`, `${d.name} is low`), body: levels(d), command: "show" });
      }
    }
  } catch (error) {
    problem.set((error as Error).message);
  }
  loading.set(false);
  widget.set({ rows: seen().filter((d) => !old(d)).map((d) => ({ id: d.name, title: d.name, note: levels(d) })), empty: say("没有连着会报电量的蓝牙设备", "No connected devices report a battery") });
}
function Show() {
  void read();
  effect(() => setChrome({ title: say("蓝牙设备电量", "Bluetooth batteries") }));
  return (
    <List
      items={[...seen()].sort((a, b) => Number(old(a)) - Number(old(b)) || least(a) - least(b))}
      loading={loading() && !seen().length}
      id={(d) => d.name}
      title={(d) => d.name}
      detail={(d) => `${levels(d)}${d.charging && !old(d) ? say("，充电中", ", charging") : ""}${old(d) ? say(`，${ago(d.at)}的`, `, ${ago(d.at)}`) : ""}`}
      selectFirst={false}
      status={problem() || (loading() ? say("正在问各个设备", "Asking your devices") : say("用无线接收器连的罗技设备读不到", "Devices on a USB receiver can’t be read"))}
      empty={say("没有会报电量的蓝牙设备", "No Bluetooth devices report a battery")}
      actions={(d) => [{ title: say("不再显示它", "Forget it"), run: async () => { if ((await ask(say(`不再显示“${d.name}”？下次连上会再出现`, `Forget “${d.name}”? It comes back when it connects`), [say("不再显示", "Forget"), say("取消", "Cancel")])) === 0) await seen.set(seen().filter((s) => s.name !== d.name)); } }]}
      always={[{ title: say("刷新", "Refresh"), shortcut: "mod+r", run: read }]}
    />
  );
}
tool({ show: { view: () => <Show /> } }, () => {
  void read();
  setInterval(() => void read(), 10 * 60_000);
});
