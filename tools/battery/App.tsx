import { colors, db, program, say, setChrome, tool, widget } from "atlas-sdk";
import { cleanup, effect, resource, Scroll, signal, Text, View } from "nsh";
import { Spark } from "../shared/Spark";

interface Battery {
  level?: number;
  health?: number;
  condition?: string;
  cycles: number;
  most?: number;
  heat?: number;
  watts: number;
  full?: number;
  first?: number;
  adapter?: number;
  plugged: boolean;
  charging: boolean;
  /** 还要几分钟充满或用完。 */
  left?: number;
}
const ready = db.run([{ sql: "CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, full INTEGER, cycles INTEGER)" }]);
const read = () => program.json<Battery>("battery", ["show"], { seconds: 20 });
/** 每天记一次容量，曲线从装上那天开始。 */
async function note(b: Battery): Promise<void> {
  if (!b.full || !b.first) return;
  await ready;
  const day = new Date().toISOString().slice(0, 10);
  await db.run([{ sql: "INSERT OR REPLACE INTO days (day, full, cycles) VALUES (?, ?, ?)", params: [day, b.full, b.cycles] }]);
}
const time = (m: number) => (m < 60 ? say(`${m} 分钟`, `${m} min`) : say(`${Math.floor(m / 60)} 小时 ${m % 60} 分`, `${Math.floor(m / 60)} h ${m % 60} min`));
const state = (b: Battery) => (b.charging ? (b.left ? say(`${time(b.left)}后充满`, `Full in ${time(b.left)}`) : say("正在充电", "Charging")) : b.plugged ? say("插着电，没有在充", "Plugged in, not charging") : b.left ? say(`还能用 ${time(b.left)}`, `${time(b.left)} left`) : say("用电池", "On battery"));
function Show() {
  const now = signal<Battery | null>(null);
  const problem = signal("");
  const load = () => read().then((b) => (now.set(b), note(b)), (error: Error) => problem.set(error.message));
  void load();
  const timer = setInterval(load, 5000);
  cleanup(() => clearInterval(timer));
  const days = resource(async () => (now(), await ready, db.query<{ day: string; full: number }>("SELECT day, full FROM days ORDER BY day DESC LIMIT 730")));
  effect(() => setChrome({ search: false, title: say("电池健康", "Battery health"), status: now() ? state(now()!) : "", actions: [{ title: say("打开系统的电池设置", "Open Battery settings"), shortcut: "mod+enter", run: () => program.json("battery", ["settings"]) }] }));
  const rows = (b: Battery): [string, string][] => [
    [say("电量", "Charge"), `${b.level ?? "?"}%`],
    [say("状态", "Condition"), b.condition ?? say("读不到", "Unavailable")],
    [say("循环次数", "Cycles"), b.most ? say(`${b.cycles}，设计能用 ${b.most} 次`, `${b.cycles} of ${b.most} rated`) : String(b.cycles)],
    ...(b.full && b.first ? [[say("满电能装", "Full charge"), `${b.full} mAh${say("，新的时候 ", ", was ")}${b.first} mAh`] as [string, string]] : []),
    ...(b.heat ? [[say("温度", "Temperature"), `${b.heat.toFixed(1)} °C`] as [string, string]] : []),
    [say("现在的功率", "Power now"), Math.abs(b.watts) < 0.1 ? say("没有进出", "None") : b.watts > 0 ? say(`充入 ${b.watts.toFixed(1)} 瓦`, `${b.watts.toFixed(1)} W in`) : say(`用掉 ${(-b.watts).toFixed(1)} 瓦`, `${(-b.watts).toFixed(1)} W out`)],
    [say("充电器", "Adapter"), b.adapter ? say(`${b.adapter} 瓦`, `${b.adapter} W`) : say("没有插", "Not connected")],
  ];
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 18 }}>
        <If when={problem()}><Text style={{ fontSize: 13, color: colors().text }}>{problem()}</Text></If>
        <If when={now()}>
          {(b) => (
            <View style={{ gap: 18 }}>
              <View style={{ gap: 2 }}>
                <Text style={{ fontSize: 34, fontWeight: 600, color: colors().text }}>{b().health ? `${b().health}%` : say("读不到", "Unavailable")}</Text>
                <Text style={{ fontSize: 13, color: colors().sub }}>{say("最大容量，和系统设置里的一样", "Maximum capacity, as shown in System Settings")}</Text>
              </View>
              <View style={{ gap: 8 }}>
                <Each of={rows(b())} key={(r) => r[0]}>
                  {(row) => (
                    <View style={{ flexDirection: "row" }}>
                      <Text style={{ width: 130, fontSize: 13, color: colors().sub }}>{row()[0]}</Text>
                      <Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{row()[1]}</Text>
                    </View>
                  )}
                </Each>
              </View>
              <If when={(days() ?? []).length > 1} else={<Text style={{ fontSize: 13, color: colors().sub }}>{say("从今天开始每天记一次容量，过几天这里会有曲线", "Capacity is noted once a day from today. A chart shows up after a few days")}</Text>}>
                <View style={{ gap: 6 }}>
                  <Text style={{ fontSize: 13, color: colors().sub }}>{say(`满电容量的变化，从 ${days()!.at(-1)!.day}`, `Full charge since ${days()!.at(-1)!.day}`)}</Text>
                  <Spark values={[...days()!].reverse().map((d) => d.full)} most={(b().first ?? 0) * 1.05} height={90} label={say("满电容量曲线", "Full charge over time")} />
                </View>
              </If>
              <Text style={{ fontSize: 13, lineHeight: 19, color: colors().sub }}>{say("想让电池老得慢，到系统的电池设置里把充电上限调到 80%，或打开“优化电池充电”", "To slow down aging, set the charge limit to 80% in Battery settings, or turn on Optimized Battery Charging")}</Text>
            </View>
          )}
        </If>
      </View>
    </Scroll>
  );
}
async function daily(): Promise<void> {
  try {
    const b = await read();
    await note(b);
    widget.set({ rows: [{ id: "show", title: b.health ? say(`最大容量 ${b.health}%`, `${b.health}% maximum capacity`) : `${b.level ?? "?"}%`, note: say(`${b.cycles} 次循环`, `${b.cycles} cycles`) }] });
  } catch (error) {
    widget.set({ rows: [], empty: (error as Error).message });
  }
}
tool({ show: { view: () => <Show /> } }, () => {
  void daily();
  setInterval(() => void daily(), 6 * 3_600_000);
});
