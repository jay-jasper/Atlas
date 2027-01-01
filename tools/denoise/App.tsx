import { Button, colors, Field, media, say, Toggle, tool, why } from "atlas-sdk";
import { cleanup, signal, Text, View } from "nsh";
import { Slide } from "../shared/Controls";
import { Files } from "../shared/files";
import { saved } from "../shared/saved";

const options = saved("options", { amount: 100, gate: false });
function Clean(props: { given?: string[] }) {
  const change = (next: Partial<ReturnType<typeof options>>) => void options.set({ ...options(), ...next });
  const first = signal<string | undefined>(props.given?.[0]);
  /** 试听到哪一步：没开、在准备、在放原来的（0）还是去噪的（1）。 */
  const trying = signal<"off" | "wait" | 0 | 1>("off");
  const problem = signal("");
  let playing: Awaited<ReturnType<typeof media.compare>> | undefined;
  let round = 0;
  const stop = () => { round++; trying.set("off"); playing?.(); playing = undefined; };
  cleanup(stop);
  const listen = async () => {
    stop();
    problem.set("");
    trying.set("wait");
    const mine = round;
    const end = (text: string) => { if (mine === round) { stop(); problem.set(text); } };
    try {
      const one = await media.compare(first()!, options(), () => { if (mine === round) trying.set(1); }, (code) => end(why(code)));
      if (mine !== round) return one();
      playing = one;
    } catch (error) {
      end((error as Error).message);
    }
  };
  const which = (n: 0 | 1) => { trying.set(n); void playing?.set({ which: n }); };
  const small = { fontSize: 12, lineHeight: 18, color: colors().sub } as const;
  return (
    <Files
      make={async (file, onStop, onProgress) => {
        const job = media.clean(file, { ...options(), add: say("（去噪）", " (clean)"), onProgress });
        onStop(job.stop);
        return { out: (await job).path };
      }}
      given={props.given}
      onFiles={(files) => { if (files[0] !== first()) { stop(); first.set(files[0]); } }}
      title={say("去除噪声", "Remove noise")}
      types={["mp3", "m4a", "wav", "aac", "aiff", "caf", "flac", "mp4", "mov", "m4v"]}
      hint={say("将录音或视频拖到这里，仅保留人声", "Drop audio or video here to keep only the voice")}
      go={(n) => (n > 1 ? say(`处理 ${n} 个`, `Clean ${n}`) : say("去除噪声", "Remove noise"))}
    >
      <Field label={say(`强度：${options().amount}%`, `Amount: ${options().amount}%`)}>
        <Slide value={options().amount / 100} step={0.05} label={say("强度", "Amount")} onChange={(v) => change({ amount: Math.round(v * 100) })} />
      </Field>
      <Toggle label={say("无人说话时静音", "Silence gaps in speech")} note={say("去除说话间隙的底噪，听感可能偏干", "Removes hiss between words. Can sound dry")} value={options().gate} onChange={(gate) => change({ gate })} />
      <If when={first()}>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
            <If when={typeof trying() === "number"} else={<Button title={trying() === "wait" ? say("正在准备", "Preparing") : say("试听 12 秒", "Try 12 seconds")} onPress={() => void (trying() === "off" && listen())} />}>
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Button title={trying() === 1 ? say("播放原声", "Play original") : say("播放去噪后", "Play cleaned")} onPress={() => which(trying() === 1 ? 0 : 1)} />
                <Button title={say("停止", "Stop")} onPress={stop} />
              </View>
            </If>
            <Text accessibilityLiveRegion="polite" style={small}>{trying() === 0 ? say("正在播放原声", "Playing the original") : trying() === 1 ? say("正在播放去噪后的声音", "Playing the cleaned version") : ""}</Text>
          </View>
          <If when={problem()}><Text style={small}>{problem()}</Text></If>
        </View>
      </If>
      <Text style={small}>{say("原文件保持不变，新文件保存在同一文件夹。视频画面不受影响。", "The original stays as it is, and the new file is saved next to it. The video image isn’t changed.")}</Text>
    </Files>
  );
}
tool({ clean: { view: (input) => <Clean given={input.files} /> } });
