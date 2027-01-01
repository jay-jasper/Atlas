// 挑着退应用、挑着推磁盘，都在搜索面板里。
import { Button, changeSetting, colors, fade, List, look, perform, say, searchText, type StuckVolume, Symbol, system, toast, type Volume } from "atlas-sdk";
import { cleanup, computed, Image, signal, Text, View } from "nsh";
import { sizeText } from "../shared/units";
import { kept, type Open, openApps, quit, sure, whyStuck } from "./deeds";

const has = (name: string) => name.toLowerCase().includes(searchText().trim().toLowerCase());
const Pic = (props: { src: string }) => <Image src={props.src} accessibilityLabel="" style={{ width: 26, height: 26 }} />;
/** 推不出来：为什么，和能做什么。 */
const Trouble = (props: { text: string; act: { title: string; run: () => unknown } | null }) => (
  <View role="alert" style={{ marginHorizontal: 12, marginTop: 8, marginBottom: 6, paddingVertical: 10, paddingHorizontal: 13, gap: 10, borderRadius: 12, flexDirection: "row", alignItems: "center", backgroundColor: fade(look().accent, 0.12) }}>
    <Symbol name="exclamationmark.triangle.fill" size={14} color={look().accent} />
    <View style={{ flex: 1, gap: 8 }}>
      <Text style={{ fontSize: 13, lineHeight: 19, color: colors().text }}>{props.text}</Text>
      <If when={props.act}>{(act) => <Button title={act().title} onPress={() => void perform(act().run)} />}</If>
    </View>
  </View>
);

/** 点一下、按回车是勾上，`⌘回车` 才退：点错一行不会真的退掉应用。一个没勾时退现在这个。 */
export function Apps() {
  const all = signal<Open[] | null>(null);
  const marked = signal<string[]>([]);
  const load = async () => {
    const now = await openApps();
    all.set(now);
    marked.set(marked().filter((key) => now.some((one) => one.key === key)));
  };
  void perform(load);
  const shown = computed(() => (all() ?? []).filter((one) => has(one.name)));
  const chosen = () => (all() ?? []).filter((one) => marked().includes(one.key));
  const mark = (one: Open) => marked.set(marked().includes(one.key) ? marked().filter((key) => key !== one.key) : [...marked(), one.key]);
  const leave = async (some: Open[]) => {
    await quit(some);
    await load();
  };
  const leaveOnly = async (one: Open) => {
    const rest = (all() ?? []).filter((other) => other.key !== one.key && !stays(other));
    if (rest.length && (await sure(say(`退出其他 ${rest.length} 个应用，只保留“${one.name}”？`, `Quit ${rest.length} other ${rest.length === 1 ? "app" : "apps"} and keep ${one.name}?`), say("退出其他", "Quit others")))) await leave(rest);
  };
  const stays = (one: Open) => kept().includes(one.id);
  return (
    <List
      items={shown()}
      loading={all() === null}
      id={(one) => one.key}
      title={(one) => one.name}
      detail={(one) => (stays(one) ? say("全部退出时保留", "Kept when quitting all") : "")}
      icon={(one) => (
        <View style={{ gap: 12, flexDirection: "row", alignItems: "center" }}>
          <View role="checkbox" accessibilityLabel={say(`选择 ${one.name}`, `Select ${one.name}`)} accessibilityState={{ checked: marked().includes(one.key) }} onPress={() => mark(one)} style={{ width: 24, height: 32, alignItems: "center", justifyContent: "center" }}>
            <Symbol name={marked().includes(one.key) ? "checkmark.circle.fill" : "circle"} size={17} color={marked().includes(one.key) ? look().accent : colors().sub} />
          </View>
          <Pic src={one.icon} />
        </View>
      )}
      selectFirst={searchText().trim() !== ""}
      placeholder={say("选择要退出的应用", "Choose apps to quit")}
      status={chosen().length ? say(`已选择 ${chosen().length} 个，按 ⌘回车退出`, `${chosen().length} selected. Press ⌘Return to quit.`) : say("按回车选择，按 ⌘回车退出", "Press Return to select, ⌘Return to quit")}
      empty={all() === null ? "" : all()!.length ? say("这个应用没有打开", "That app isn’t open") : say("没有打开的应用", "No apps are open")}
      // 用鼠标勾的，列表里没有选中的一条，这件事也要在
      always={chosen().length ? [{ title: say(`退出所选的 ${chosen().length} 个`, `Quit ${chosen().length} selected`), shortcut: "mod+enter", run: () => leave(chosen()) }] : []}
      actions={(one) => [
        { title: marked().includes(one.key) ? say("取消选择", "Deselect") : say("选择", "Select"), run: () => mark(one) },
        ...(chosen().length ? [] : [{ title: say(`退出“${one.name}”`, `Quit ${one.name}`), shortcut: "mod+enter", run: () => leave([one]) }]),
        { title: say(`只保留“${one.name}”，退出其他`, `Quit all except ${one.name}`), run: () => leaveOnly(one) },
        { title: stays(one) ? say("全部退出时不再保留", "Don’t keep when quitting all") : say("全部退出时保留", "Keep when quitting all"), run: () => changeSetting("keep", stays(one) ? kept().filter((id) => id !== one.id) : [...kept(), one.id]) },
      ]}
    />
  );
}

/** 一块一块推。推不出来就在上面写是谁占着，能请它退出再推。 */
export function Disks() {
  const all = signal<Volume[] | null>(null);
  const stuck = signal<(StuckVolume & { path: string }) | null>(null);
  const busy = signal("");
  const load = async () => void all.set(await system.volumes());
  // 开着时插上、拔掉的，马上跟上
  let [gone, stop] = [false, () => {}];
  cleanup(() => { gone = true; stop(); });
  void perform(async () => {
    stop = await system.onVolumes(all.set, () => void perform(load));
    if (gone) stop();
  });
  const shown = computed(() => (all() ?? []).filter((one) => has(one.name)));
  const push = async (one: Volume) => {
    if (busy()) return;
    stuck.set(null);
    busy.set(one.path);
    try {
      const { done, failed } = await system.eject([one.path]);
      if (failed[0]) stuck.set({ ...failed[0], path: one.path });
      else if (done.length) toast(say(`已推出“${one.name}”，可以拔出了`, `Ejected “${one.name}”. You can unplug it now.`));
    } finally {
      busy.set("");
    }
    await load();
  };
  /** 占着它的都是能请走的应用时，才能替用户退。 */
  const again = () => {
    const now = stuck();
    const one = all()?.find((disk) => disk.path === now?.path);
    if (!now || !one || !now.by.length || !now.by.every((one) => one.app)) return null;
    const names = now.by.map((app) => app.name);
    return {
      title: say(`退出${names.map((name) => `“${name}”`).join("")}后重试`, `Quit ${names.join(", ")} and try again`),
      run: async () => {
        if (!(await quit(now.by.map((one) => one.app!))).length) await push(one);
      },
    };
  };
  return (
    <List
      header={<If when={stuck()}>{(one) => <Trouble text={whyStuck(one())} act={again()} />}</If>}
      items={shown()}
      loading={all() === null}
      id={(one) => one.path}
      title={(one) => one.name}
      detail={(one) => (busy() === one.path ? say("正在推出…", "Ejecting…") : one.with.length ? say(`和“${one.with.join("”“")}”一起推出`, `Ejects with ${one.with.join(", ")}`) : one.size ? say(`剩余 ${sizeText(one.free)}，共 ${sizeText(one.size)}`, `${sizeText(one.free)} free of ${sizeText(one.size)}`) : "")}
      icon={(one) => <Pic src={one.icon} />}
      selectFirst={searchText().trim() !== ""}
      placeholder={say("选择要推出的磁盘", "Choose a disk to eject")}
      empty={all() === null ? "" : all()!.length ? say("没有找到磁盘", "No disks found") : say("没有可推出的磁盘", "No disks to eject")}
      always={again() ? [again()!] : []}
      actions={(one) => [{ title: say(`推出“${one.name}”`, `Eject ${one.name}`), run: () => push(one) }]}
    />
  );
}
