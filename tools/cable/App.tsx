import { colors, program, say, setChrome, tool } from "atlas-sdk";
import { cleanup, Scroll, signal, Text, View } from "nsh";

interface Port {
  name: string;
  on: boolean;
  lines: string[];
  warn?: string;
}
function Show() {
  const ports = signal<Port[] | null>(null);
  const problem = signal("");
  setChrome({ search: false, title: say("线缆诊断", "Cable check"), status: say("插上或拔掉，这里马上变", "Updates as you plug and unplug") });
  const load = () => program.json<Port[]>("cable", ["show"]).then((found) => ports.set(found), (error: Error) => problem.set(error.message));
  void load();
  const timer = setInterval(load, 1500);
  cleanup(() => clearInterval(timer));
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
