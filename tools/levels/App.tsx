import { audio, Choices, colors, say, setChrome, tool, why } from "atlas-sdk";
import { cleanup, resource, signal, Text, untracked, View } from "nsh";
import { saved } from "../shared/saved";

const source = saved("source", "system");
/** 表从多小开始画，分贝。 */
const FLOOR = -60;
const part = (db: number) => Math.min(1, Math.max(0, (db - FLOOR) / -FLOOR));
function Show() {
  const mics = resource(audio.mics);
  const now = signal({ peak: [-90, -90], rms: [-90, -90] });
  /** 出现过的最高值，点一下清掉。 */
  const most = signal([-90, -90]);
  const problem = signal("");
  let stop: (() => void) | undefined;
  /** 换了听哪里就加一，旧的那个说什么都不理。 */
  let round = 0;
  const listen = async () => {
    stop?.();
    stop = undefined;
    const mine = ++round;
    problem.set("");
    const [from = "", ...mic] = source().split(":");
    try {
      const own = await audio.levels(from, (level) => {
        if (mine !== round) return;
        const old = now();
        // 落得慢一点，看得清
        now.set({ peak: level.peak.map((v, n) => Math.max(v, old.peak[n]! - 1.2)), rms: level.rms.map((v, n) => Math.max(v, old.rms[n]! - 1.5)) });
        most.set(level.peak.map((v, n) => Math.max(v, most()[n]!)));
      }, { mic: mic.join(":") || undefined, onEnd: (reason) => { if (mine === round) problem.set(why(reason)); } });
      if (mine === round) stop = own;
      else own();
    } catch (error) {
      if (mine === round) problem.set((error as Error).message);
    }
  };
  untracked(() => void source.ready.then(() => { if (round === 0) void listen(); }));
  cleanup(() => { round = -1; stop?.(); });
  setChrome({ search: false, title: say("电平表", "Level meter"), actions: [{ title: say("重置最高值", "Reset peaks"), run: () => most.set([-90, -90]) }] });
  const text = (db: number) => (db <= -89 ? "-∞" : db.toFixed(1));
  return (
    <View style={{ flex: 1, padding: 24, gap: 22 }}>
      <Choices label={say("声音来源", "Source")} value={source()} options={[{ value: "system", title: say("电脑的声音", "System audio") }, { value: "mic", title: say("麦克风", "Microphone") }, ...(mics() ?? []).map((m) => ({ value: `mic:${m.id}`, title: m.name }))]} onChange={(value) => { most.set([-90, -90]); void source.set(value).then(listen); }} />
      <If when={problem()} else={
        <View style={{ gap: 18 }}>
          <Each of={[0, 1]}>
            {(c) => (
              <View accessibilityLabel={say(`${c() ? "右" : "左"}声道最高 ${text(most()[c()]!)} 分贝`, `${c() ? "Right" : "Left"} channel peak ${text(most()[c()]!)} decibels`)} style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                <Text style={{ width: 20, fontSize: 13, color: colors().sub }}>{c() ? say("右", "R") : say("左", "L")}</Text>
                <View style={{ flex: 1, height: 22, borderRadius: 5, backgroundColor: colors().selected, overflow: "hidden" }}>
                  <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${part(now().rms[c()]!) * 100}%`, backgroundColor: "#30a46c" }} />
                  <View style={{ position: "absolute", top: 0, bottom: 0, width: 3, left: `${part(now().peak[c()]!) * 99}%`, backgroundColor: now().peak[c()]! > -1 ? "#e5484d" : colors().text }} />
                </View>
                <Text style={{ width: 110, textAlign: "right", fontSize: 15, fontVariant: ["tabular-nums"], color: most()[c()]! > -1 ? "#e5484d" : colors().text }}>{`${text(most()[c()]!)} dBTP`}</Text>
              </View>
            )}
          </Each>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors().sub }}>{say("色条表示平均响度，细线表示真峰值。右侧数字是出现过的最高值，超过 -1 时变红，压缩成 MP3、AAC 后可能会破音。", "The bars show the average level and the thin line shows the true peak. The number on the right is the highest so far. Above -1 it turns red, because the sound may distort once compressed to MP3 or AAC.")}</Text>
        </View>
      }>
        <Text style={{ fontSize: 14, lineHeight: 21, color: colors().text }}>{problem()}</Text>
      </If>
    </View>
  );
}
tool({ show: { view: () => <Show /> } });
