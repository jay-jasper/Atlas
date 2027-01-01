import { accent, Button, colors, commands, fade, openWindow, program, type Running, say, setChrome, setting, toast, tool } from "atlas-sdk";
import { effect, platform, resource, Scroll, signal, Text, View } from "nsh";
import { Check, Slide } from "../shared/Controls";
import { parseKeys, showKeys } from "../shared/keys";
import { saved } from "../shared/saved";
import { Prefs } from "./Prefs";
import { move, type Trip, where } from "./together";

interface Display {
  key: string;
  name: string;
  inside: boolean;
  how: "system" | "channel" | "soft";
  /** `dark` 是亮度到底以后，再用软件压暗几成。 */
  values: Record<string, number>;
  /** 亮度最低能到多少；不高过 `low` 就算到底了。 */
  bottom: number;
  low: number;
}
const displays = signal<Display[] | null>(null);
/** 用户调过的，重启后也还是这样。软件调暗的不记，免得一打开就是暗的。 */
const chosen = saved<Record<string, Record<string, number>>>("chosen", {});
let helper: Running | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
/** 拖着、跟着变的时候一直在来，停了再写。 */
function remember(key: string, what: string, value: number, wait: number): void {
  fresh.set(`${key} ${what}`, () => { const now = chosen(); return { ...now, [key]: { ...now[key], [what]: value } }; });
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const all = [...fresh.values()];
    fresh.clear();
    for (const next of all) await chosen.set(next());
  }, wait);
}
const fresh = new Map<string, () => Record<string, Record<string, number>>>();
function put(all: Record<string, number>, what: string): void {
  displays.set((displays() ?? []).map((d) => {
    const value = all[d.key];
    if (value === undefined) return d;
    // 亮度离了底，压暗就收掉，本地程序也是这样算的
    const values: Record<string, number> = { ...d.values, [what]: value };
    if (what === "light" && values.dark !== undefined && value > d.low) values.dark = 0;
    return { ...d, values };
  }));
  for (const d of displays()!) if (d.how === "channel" && what !== "dark" && all[d.key] !== undefined) remember(d.key, what, all[d.key]!, 400);
}
function change(d: Display, what: string, value: number): void {
  const next = what === "light" ? Math.max(value, d.bottom) : value;
  put({ [d.key]: next }, what);
  void helper?.send({ key: d.key, what, value: next });
}
/** 单独调的那几块，不跟着别的一起变。 */
const apart = saved<string[]>("apart", []);
const group = () => (displays() ?? []).filter((d) => !apart().includes(d.key));
const parts = () => group().map((d) => ({ key: d.key, light: d.values.light!, bottom: d.bottom }));
const trip = signal<Trip | null>(null);
function together(at: number): void {
  const next = move(trip(), parts(), at);
  trip.set(next);
  put(next.out, "light");
  void helper?.send({ all: next.out });
}
/** 到底了的、已经压着的，才有“再压暗”。只能软件调的那种，一根滑块就到最暗。 */
const deep = (d: Display) => d.values.dark !== undefined && (d.values.light! <= d.low || d.values.dark > 0);
const dimmed = () => (displays() ?? []).some((d) => (d.values.dark ?? 0) > 0 || (d.how === "soft" && d.values.light! < 1));
interface News {
  displays?: Display[];
  /** 按键、命令调的，和跟着内建屏变的。 */
  set?: { key: string; what: string; value: number };
  problem?: string;
}
function hear(m: News): void {
  if (m.problem) return toast(m.problem, true);
  if (m.displays) displays.set(m.displays);
  if (m.set && m.set.what !== "dark" && displays()?.find((d) => d.key === m.set!.key)?.how === "channel") remember(m.set.key, m.set.what, m.set.value, 2000);
}
async function nudge(up: boolean): Promise<void> {
  if (!helper) return toast(say("还在找显示器，等几秒再试", "Still looking for your displays. Try again in a few seconds"), true);
  await helper.send({ nudge: up });
}
async function restore(): Promise<void> {
  if (!helper) return toast(say("还在找显示器，等几秒再试", "Still looking for your displays. Try again in a few seconds"), true);
  await helper.send({ restore: true });
}
const wishes = () => ({ keys: setting<boolean>("keys") ?? false, volume: setting<boolean>("volume") ?? false, follow: setting<boolean>("follow") ?? false, apart: apart() });
const names: Record<string, () => string> = { light: () => say("亮度", "Brightness"), dark: () => say("再压暗", "Dim more"), contrast: () => say("对比度", "Contrast"), volume: () => say("音量", "Volume") };
function Line(props: { name: string; label: string; value: number; onChange: (value: number) => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Text style={{ width: 70, fontSize: 13, color: colors().sub }}>{props.name}</Text>
      <Slide label={props.label} value={props.value} onChange={props.onChange} />
      <Text style={{ width: 40, fontSize: 13, textAlign: "right", fontVariant: ["tabular-nums"], color: colors().text }}>{Math.round(props.value * 100)}%</Text>
    </View>
  );
}
function Show() {
  setChrome({ search: false, title: say("显示器控制", "Displays"), actions: [{ title: say("重新找一遍", "Look again"), shortcut: "mod+r", run: () => helper?.send({ look: true }) }, { title: say("恢复亮度", "Restore brightness"), run: restore }] });
  const several = () => (displays() ?? []).length > 1;
  const keys = resource(() => commands.hotkeys().catch(() => []));
  const key = () => { const combo = parseKeys(keys()?.find((one) => one.id === "restore")?.keys ?? ""); return combo ? showKeys(combo) : ""; };
  const join = (d: Display, on: boolean) => { trip.set(null); void apart.set(on ? apart().filter((one) => one !== d.key) : [...apart(), d.key]); };
  return (
    <If when={displays()?.length} else={
      <View accessibilityLiveRegion="polite" style={{ flex: 1, padding: 32, gap: 6, alignItems: "center", justifyContent: "center" }}>
        <Text style={{ fontSize: 15, fontWeight: 600, color: colors().text }}>{displays() ? say("没找到显示器", "No displays found") : say("正在问显示器", "Asking your displays")}</Text>
        <Text style={{ fontSize: 13, lineHeight: 19, textAlign: "center", color: colors().sub }}>{displays() ? say("接好以后，按 ⌘R 再找一遍", "Connect one, then press ⌘R to look again") : say("有的显示器回得慢，要等几秒", "Some take a few seconds to answer")}</Text>
      </View>
    }>
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 22 }}>
        <If when={several() && group().length > 1}>
          <View style={{ marginHorizontal: -12, paddingHorizontal: 12, paddingVertical: 11, borderRadius: 12, backgroundColor: fade(accent(), 0.12) }}>
            <Line name={say("一起调", "Together")} label={say("几块屏一起调亮度", "Brightness of all displays together")} value={where(trip(), parts())} onChange={together} />
          </View>
        </If>
        <Each of={displays() ?? []} key={(d) => d.key}>
          {(d) => (
            <View style={{ gap: 8 }}>
              <View style={{ minHeight: 20, gap: 12, flexDirection: "row", alignItems: "center" }}>
                <Text style={{ flex: 1, fontSize: 15, fontWeight: 600, numberOfLines: 1, color: colors().text }}>{d().name}</Text>
                <If when={several()}>
                  <View style={{ gap: 7, flexDirection: "row", alignItems: "center" }}>
                    <Check on={!apart().includes(d().key)} label={say(`${d().name} 一起调`, `Adjust ${d().name} together`)} onChange={(on) => join(d(), on)} />
                    <Text style={{ fontSize: 13, color: colors().sub }}>{say("一起调", "Together")}</Text>
                  </View>
                </If>
              </View>
              <Each of={["light", "dark", "contrast", "volume"].filter((n) => (n === "dark" ? deep(d()) : d().values[n] !== undefined))}>
                {(what) => <Line name={names[what()]!()} label={`${d().name} ${names[what()]!()}`} value={d().values[what()] ?? 0} onChange={(v) => change(d(), what(), v)} />}
              </Each>
              <If when={d().how === "soft"}><Text style={{ fontSize: 13, lineHeight: 19, color: colors().sub }}>{say("这块显示器不接受电脑的控制，只能把画面调暗，灯不会变暗。看看它菜单里的 DDC/CI 有没有打开；有些转接头也会挡住", "This display doesn’t accept control from your Mac, so only the picture gets darker. Check that DDC/CI is on in its menu. Some adapters block it too")}</Text></If>
            </View>
          )}
        </Each>
        <If when={dimmed()}>
          <View style={{ gap: 14, flexDirection: "row", alignItems: "center" }}>
            <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: colors().sub }}>{key() ? say(`看不清时，按 ${key()} 马上恢复`, `If you can’t see well, press ${key()} to go back`) : say("给“恢复亮度”设个快捷键，看不清时也能马上恢复", "Give “Restore brightness” a shortcut so you can go back even if you can’t see well")}</Text>
            <Button title={say("恢复亮度", "Restore brightness")} onPress={() => void restore()} />
          </View>
        </If>
      </View>
    </Scroll>
    </If>
  );
}
const windows = platform.os === "windows";
tool({
  show: { view: () => <Show /> }, brighter: { run: () => nudge(true) }, dimmer: { run: () => nudge(false) }, restore: { run: restore },
  // 不在清单里，只给 Windows 的设置用：清单里的设置不能按系统写，现成的那页会把收不到的亮度键也列出来
  settings: { window: { title: () => say("设置", "Settings"), width: 580, height: 640, minWidth: 480, minHeight: 420, view: () => <Prefs /> } },
}, async () => {
  await Promise.all([chosen.ready, apart.ready]);
  helper = await program.start<News>("displays", ["stay"], {
    message: hear,
    end: ({ err }) => { if (err.trim()) toast(err.trim(), true); },
    keep: true,
    first: () => ({ chosen: chosen(), ...wishes() }),
  });
  effect(() => void helper?.send(wishes()));
}, undefined, windows ? () => openWindow("settings") : undefined);
