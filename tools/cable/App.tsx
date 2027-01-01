import { colors, type Port, say, setChrome, system, tool } from "atlas-sdk";
import { cleanup, Scroll, signal, Text, View } from "nsh";

interface Told {
  name: string;
  on: boolean;
  lines: string[];
  warn: string;
}
const SPEEDS: Record<number, string> = { 480: "480 Mbps", 5000: "5 Gbps", 20000: "20 Gbps", 40000: "40 Gbps", 80000: "80 Gbps" };
/** 一个口写成话，要紧的单独说。 */
function tellPort(port: Port): Told {
  const name = port.type === "MagSafe" ? "MagSafe" : say(`${port.type} 端口 ${port.number}`, `${port.type} port ${port.number}`);
  if (!port.on) return { name, on: false, lines: [say("未连接", "Nothing plugged in")], warn: port.wet ? wet() : "" };
  const lines: string[] = [];
  let warn = "";
  const { charger, link, cable } = port;
  if (charger) {
    lines.push(say(`此端口最多可为 Mac 供电 ${charger.watts} 瓦`, `This port can charge your Mac at up to ${charger.watts} W`));
    if (charger.most > charger.watts + 5) lines.push(say(`充电器最高支持 ${charger.most} 瓦，目前未达到上限`, `The charger supports up to ${charger.most} W, which isn’t fully used`));
    if (charger.watts < 30) warn = say("充电会很慢。建议使用 60 瓦以上的充电器。", "Charging will be slow. Try a charger with 60 W or more.");
  }
  if (link?.kind === "thunderbolt") lines.push(say("当前使用雷雳或 USB4，速度最快", "Using Thunderbolt or USB4, the fastest option"));
  else if (link?.kind === "usb3") lines.push(say(`当前速度为 ${link.speed}`, `Running at ${link.speed}`));
  else if (link && port.display === undefined) lines.push(say(`当前速度仅 ${link.speed}，复制大文件会较慢`, `Only running at ${link.speed}. Large copies will be slow`));
  if (port.display !== undefined) lines.push(say("已连接显示器", "Connected to a display") + (port.display && say(`“${port.display}”`, ` “${port.display}”`)));
  // MagSafe 的线是配套的，没什么好说
  if (port.type !== "MagSafe" && cable) {
    lines.push(say(`此线缆最高支持 ${SPEEDS[cable.mbps]}、${cable.watts} 瓦`, `This cable supports up to ${SPEEDS[cable.mbps]} and ${cable.watts} W`));
    if (cable.mbps === 480 && !warn) warn = say("这是充电线，传输数据很慢。连接硬盘或显示器请换用其他线缆。", "This is a charging cable and transfers data slowly. Use another one for drives and displays.");
  } else if (port.type !== "MagSafe" && port.silentCable) lines.push(say("线缆未提供规格信息，无法获取最高速度", "The cable doesn’t report its limits, so its top speed can’t be read"));
  return { name, on: true, lines: lines.length ? lines : [say("已连接设备，但无法识别", "Something is plugged in, but it can’t be identified")], warn: port.wet ? wet() : warn };
}
const wet = () => say("端口内可能有液体。请拔下线缆，晾干后再使用。", "There may be liquid in this port. Unplug the cable and let the port dry.");
function Show() {
  const ports = signal<Told[] | null>(null);
  const problem = signal("");
  setChrome({ search: false, title: say("线缆诊断", "Cable check"), status: say("插拔线缆时会自动更新", "Updates as you plug and unplug") });
  const stop = system.onPorts((all) => ports.set(all.map(tellPort).sort((a, b) => Number(b.on) - Number(a.on))), (why) => problem.set(why));
  stop.catch((error: Error) => problem.set(error.message));
  cleanup(() => void stop.then((stop) => stop(), () => {}));
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 18 }}>
        <If when={problem()}><Text style={{ fontSize: 13, color: colors().text }}>{problem()}</Text></If>
        <If when={ports()?.length === 0}><Text style={{ fontSize: 13, color: colors().sub }}>{say("这台 Mac 不提供端口信息", "This Mac doesn’t report on its ports")}</Text></If>
        <Each of={ports() ?? []} key={(p) => p.name}>
          {(port) => (
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 15, fontWeight: 600, color: port().on ? colors().text : colors().sub }}>{port().name}</Text>
              <If when={port().warn}><Text style={{ fontSize: 14, lineHeight: 20, fontWeight: 500, color: colors().text }}>{port().warn}</Text></If>
              <Each of={port().lines}>{(line) => <Text style={{ fontSize: 14, lineHeight: 20, color: port().on ? colors().text : colors().sub }}>{line()}</Text>}</Each>
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}
tool({ show: { view: () => <Show /> } });
