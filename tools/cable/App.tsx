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
  const name = port.type === "MagSafe" ? "MagSafe" : say(`${port.type} 第 ${port.number} 个口`, `${port.type} port ${port.number}`);
  if (!port.on) return { name, on: false, lines: [say("没有插东西", "Nothing plugged in")], warn: port.wet ? wet() : "" };
  const lines: string[] = [];
  let warn = "";
  const { charger, link, cable } = port;
  if (charger) {
    lines.push(say(`这个口最多能给电脑供 ${charger.watts} 瓦的电`, `This port can feed your Mac up to ${charger.watts} W`));
    if (charger.most > charger.watts + 5) lines.push(say(`充电器能给 ${charger.most} 瓦，现在没用满`, `The charger can give ${charger.most} W, so there’s room left`));
    if (charger.watts < 30) warn = say("充电会很慢。换一个 60 瓦以上的充电器试试", "Charging will be slow. Try a charger with 60 W or more");
  }
  if (link?.kind === "thunderbolt") lines.push(say("现在走的是雷雳或 USB4，最快的那种", "Running Thunderbolt or USB4, the fastest kind"));
  else if (link?.kind === "usb3") lines.push(say(`现在的速度是 ${link.speed}`, `Running at ${link.speed}`));
  else if (link && port.display === undefined) lines.push(say(`现在的速度只有 ${link.speed}，拷大文件会慢`, `Only running at ${link.speed}. Large copies will be slow`));
  if (port.display !== undefined) lines.push(say("接着显示器", "Driving a display") + (port.display && say(`“${port.display}”`, ` “${port.display}”`)));
  // MagSafe 的线是配套的，没什么好说
  if (port.type !== "MagSafe" && cable) {
    lines.push(say(`这根线最快 ${SPEEDS[cable.mbps]}，最多 ${cable.watts} 瓦`, `This cable tops out at ${SPEEDS[cable.mbps]} and ${cable.watts} W`));
    if (cable.mbps === 480 && !warn) warn = say("这是充电线，传东西很慢。接硬盘或显示器要换一根", "This is a charging cable and moves data slowly. Use another one for drives and displays");
  } else if (port.type !== "MagSafe" && port.silentCable) lines.push(say("线没有报自己的上限，读不出它最快多少", "The cable doesn’t report its limits, so its top speed can’t be read"));
  return { name, on: true, lines: lines.length ? lines : [say("插着东西，但读不出是什么", "Something is plugged in, but it can’t be identified")], warn: port.wet ? wet() : warn };
}
const wet = () => say("口里可能有水。先拔掉，晾干再用", "There may be liquid in this port. Unplug it and let it dry");
function Show() {
  const ports = signal<Told[] | null>(null);
  const problem = signal("");
  setChrome({ search: false, title: say("线缆诊断", "Cable check"), status: say("插上或拔掉，这里马上变", "Updates as you plug and unplug") });
  const stop = system.onPorts((all) => ports.set(all.map(tellPort).sort((a, b) => Number(b.on) - Number(a.on))), (why) => problem.set(why));
  stop.catch((error: Error) => problem.set(error.message));
  cleanup(() => void stop.then((stop) => stop(), () => {}));
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 18 }}>
        <If when={problem()}><Text style={{ fontSize: 13, color: colors().text }}>{problem()}</Text></If>
        <If when={ports()?.length === 0}><Text style={{ fontSize: 13, color: colors().sub }}>{say("这台电脑读不出接口的情况", "This Mac doesn’t report on its ports")}</Text></If>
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
