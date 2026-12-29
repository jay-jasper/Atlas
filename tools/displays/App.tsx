import { colors, program, type Running, say, setChrome, setting, toast, tool } from "atlas-sdk";
import { effect, Scroll, signal, Text, View } from "nsh";
import { Slide } from "../shared/Controls";
import { saved } from "../shared/saved";

interface Display {
  key: string;
  name: string;
  inside: boolean;
  how: "system" | "channel" | "soft";
  values: Record<string, number>;
}
const displays = signal<Display[] | null>(null);
/** 用户调过的，重启后也还是这样。软件调暗的不记，免得一打开就是暗的。 */
const chosen = saved<Record<string, Record<string, number>>>("chosen", {});
let helper: Running | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
function change(d: Display, what: string, value: number): void {
  displays.set((displays() ?? []).map((x) => (x.key === d.key ? { ...x, values: { ...x.values, [what]: value } } : x)));
  void helper?.send({ key: d.key, what, value });
  clearTimeout(timer);
  if (d.how === "channel") timer = setTimeout(() => void chosen.set({ ...chosen(), [d.key]: { ...chosen()[d.key], [what]: value } }), 400);
}
const names: Record<string, () => string> = { light: () => say("亮度", "Brightness"), contrast: () => say("对比度", "Contrast"), volume: () => say("音量", "Volume") };
function Show() {
  setChrome({ search: false, title: say("显示器控制", "Displays"), actions: [{ title: say("重新找一遍", "Look again"), shortcut: "mod+r", run: () => helper?.send({ look: true }) }] });
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 22 }}>
        <If when={displays() === null}><Text style={{ fontSize: 13, color: colors().sub }}>{say("正在问显示器", "Asking your displays")}</Text></If>
        <Each of={displays() ?? []} key={(d) => d.key}>
          {(d) => (
            <View style={{ gap: 8 }}>
              <Text style={{ fontSize: 15, fontWeight: 600, color: colors().text }}>{d().name}</Text>
              <Each of={["light", "contrast", "volume"].filter((n) => d().values[n] !== undefined)}>
                {(what) => (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <Text style={{ width: 70, fontSize: 13, color: colors().sub }}>{names[what()]!()}</Text>
                    <Slide label={`${d().name} ${names[what()]!()}`} value={d().values[what()]!} onChange={(v) => change(d(), what(), v)} />
                    <Text style={{ width: 40, fontSize: 13, textAlign: "right", color: colors().text }}>{Math.round(d().values[what()]! * 100)}%</Text>
                  </View>
                )}
              </Each>
              <If when={d().how === "soft"}><Text style={{ fontSize: 13, lineHeight: 19, color: colors().sub }}>{say("这块显示器不接受电脑的控制，只能把画面调暗，灯不会变暗。看看它菜单里的 DDC/CI 有没有打开；有些转接头也会挡住", "This display doesn’t accept control from your Mac, so only the picture gets darker. Check that DDC/CI is on in its menu. Some adapters block it too")}</Text></If>
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}
tool({ show: { view: () => <Show /> } }, async () => {
  await chosen.ready;
  helper = await program.start<{ displays?: Display[]; problem?: string }>("displays", ["stay"], {
    message: (m) => (m.problem ? toast(m.problem, true) : m.displays && displays.set(m.displays)),
    end: ({ err }) => { if (err.trim()) toast(err.trim(), true); },
    keep: true,
    first: () => ({ chosen: chosen(), keys: setting<boolean>("keys") ?? false }),
  });
  effect(() => void helper?.send({ keys: setting<boolean>("keys") ?? false }));
});
