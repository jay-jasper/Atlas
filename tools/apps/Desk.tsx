// 应用管理的大窗口。第一眼是两句能点的话：多少个很久没用、多少个有新版本。下面是表，点一行右边就是它。
import { accent, Act, AppsSetting, BAR, Desk, DeskBar, fade, files, Looks, Nothing, openInAtlas, copyText, page, perform, say, saveSetting, SearchBox, Segments, setting, SettingGroup, SettingRow, Shortcuts, Symbol, toast, Toggle } from "atlas-sdk";
import { cleanup, computed, effect, Image, type InputRef, keymap, List, type ListRef, type Point, resource, Scroll, signal, Text, untracked, View } from "nsh";
import { AlertDialog, TitleBar } from "nsh/base";
import { Menu } from "nsh/desktop";
import { here as paths } from "../shared/paths";
import { sizeText } from "../shared/units";
import { ago, brewLine, type By, clockOf, type Entry, type Group, grouped, hasNewer, idle, isIgnored, isLoose, isSkipped, merge, type Row, rows, type Update, type Which, wingetLine } from "./list";
import { PastList, PlanList } from "./Remove";
import { apps, bigIcon, busyChecking, busyMoving, check, checking, justNow, lastCheck, load, measured, openApp, pasts, putBack, quiet, skip, stopChecking, trouble, updates, wayTo } from "./store";
import { fromOf, isFile, storeName, windows } from "./words";

const here = { when: "always", scope: "window" } as const;
const calm = { when: "notEditing", scope: "window" } as const;
const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;

export function Table(props: { at?: string; path?: string }) {
  const settings = signal(props.at === "settings");
  void load();
  if (props.at === "updates" || (setting("check") === true && !untracked(checking))) void check();
  else void lastCheck();
  cleanup(stopChecking);
  return <Desk><If when={settings()} else={<Main which={props.at === "updates" ? "newer" : "all"} clean={props.at === "clean" ? props.path : undefined} />}><Prefs back={() => settings.set(false)} /></If></Desk>;
}

const ignore = (id: string, on: boolean) => saveSetting("ignore", on ? [...quiet().ignored, id] : quiet().ignored.filter((one) => one !== id));

function Main(props: { which: Which; clean?: string }) {
  const which = signal(props.which);
  const text = signal("");
  /** 没点过列名：大小没量完时按名字排，量完按大小，不边量边跳。 */
  const sort = signal<{ by: By; down: boolean } | null>(null);
  const sorted = () => sort() ?? (measured() ? { by: "size" as By, down: true } : { by: "name" as By, down: false });
  /** 右边是哪个应用；`clean` 是直接看要删什么。 */
  const picked = signal<{ path: string; clean: boolean } | null>(props.clean ? { path: props.clean, clean: true } : null);
  const past = signal(false);
  /** 刚卸完的那个，底下留一条能放回去的话。 */
  const done = signal<string | null>(null);
  const over = signal(false);
  const all = computed(() => merge(apps() ?? [], updates()));
  const shown = computed(() => rows(all(), { which: which(), text: text(), ...sorted() }, quiet()));
  const entries = computed((): Entry[] => (which() === "newer" ? grouped(shown(), quiet()) : shown().map((row) => ({ row }))));
  const chosen = () => all().find((row) => row.path === picked()?.path);
  const old = computed(() => (apps() ?? []).filter((app) => idle(app)));
  const newer = computed(() => all().filter((row) => hasNewer(row, quiet())));
  const biggest = computed(() => Math.max(1, ...(apps() ?? []).map((a) => a.size ?? 0)));
  /** 窗口窄又开着右边时，省掉长条，名字才放得下。 */
  const tight = signal(false);
  let box: InputRef | undefined;
  let list: ListRef | undefined;

  const pick = (path: string, clean = false) => { past.set(false); picked.set({ path, clean }); };
  const step = (by: number) => {
    const at = shown().findIndex((row) => row.path === picked()?.path);
    const next = shown()[at < 0 ? 0 : Math.min(shown().length - 1, Math.max(0, at + by))];
    if (!next || busyMoving()) return;
    pick(next.path);
    list?.scrollToIndex({ index: entries().findIndex((one) => "row" in one && one.row.path === next.path), viewPosition: 0.5, animated: false });
  };
  const clean = (row?: Row) => row?.id !== undefined && !busyMoving() && pick(row.path, true);
  const back = async () => {
    const last = pasts()[0];
    if (!last || busyMoving()) return;
    const { action } = await AlertDialog.show({
      title: windows ? say(`放回“${last.name}”的文件和设置？`, `Put back files and settings from “${last.name}”?`) : say(`将“${last.name}”放回原处？`, `Put “${last.name}” back?`), description: windows ? say(`移除时间：${clockOf(last.at)}。可以放回 ${last.left} 项，应用本身需要重新安装。`, `Removed ${clockOf(last.at)}. ${last.left} ${last.left === 1 ? "item" : "items"} can be put back. The app itself has to be installed again.`) : say(`卸载时间：${clockOf(last.at)}。仍有 ${last.left} 项在废纸篓中。`, `Uninstalled ${clockOf(last.at)}. ${last.left} ${last.left === 1 ? "item is" : "items are"} still in the Trash.`), closeOnEscape: true,
      actions: [{ id: "no", label: say("取消", "Cancel"), role: "cancel" }, { id: "yes", label: say("放回原处", "Put back") }],
    });
    if (action === "yes") { done.set(null); await putBack(last); }
  };
  keymap.bind("mod+f", () => box?.focus(), here);
  keymap.bind("mod+r", () => void check(), here);
  keymap.bind("escape", () => (busyMoving() ? undefined : picked()?.clean ? picked.set({ path: picked()!.path, clean: false }) : picked() ? picked.set(null) : past() ? past.set(false) : text() ? text.set("") : which.set("all")), here);
  keymap.bind("up", () => step(-1), { ...calm, repeat: true });
  keymap.bind("down", () => step(1), { ...calm, repeat: true });
  keymap.bind("mod+backspace", () => void clean(chosen()), { ...calm, overFocused: "pointer" });
  keymap.bind("mod+z", () => void perform(back), calm);

  const menu = (row: Row, at: Point) => {
    const { update } = row;
    const way = update && wayTo(update, row.id);
    const real = row.id !== undefined;
    void Menu.popup([
      real && isFile(row.path) && { label: say("在访达中显示", "Show in Finder"), symbol: "folder", onSelect: () => void perform(() => files.reveal(row.path)) },
      way && { label: way.title, symbol: way.symbol, onSelect: () => void perform(way.run) },
      real && !way && { label: say("打开", "Open"), symbol: "arrow.up.forward.app", onSelect: () => void perform(() => openApp(row.path, row.id)) },
      hasNewer(row, quiet()) && { label: say("跳过此版本", "Skip this version"), symbol: "bell.slash", onSelect: () => skip(row.path, update!.found) },
      real && !isIgnored(row, quiet()) && { label: say("忽略更新", "Ignore updates"), symbol: "eye.slash", onSelect: () => void ignore(row.id!, true) },
      real && { type: "separator" as const },
      real && { label: say("卸载…", "Uninstall…"), symbol: "trash", onSelect: () => void clean(row) },
    ], at);
  };
  const dropped = (uris: string[]) => {
    over.set(false);
    // Windows 上的应用不是一个能拖的文件
    if (windows) return;
    const path = uris.map(paths.pathOf).map((one) => one.replace(/\/$/, "")).find((one) => one.endsWith(".app"));
    if (!path || busyMoving()) return;
    if (apps()?.some((a) => a.path === path)) pick(path, true);
    else toast(say("只能卸载“应用程序”文件夹中的应用", "Only apps in the Applications folder can be uninstalled here"), true);
  };
  const note = () => {
    const list = apps();
    return !list ? "" : measured() ? say(`${list.length} 个应用，共 ${sizeText(list.reduce((sum, a) => sum + (a.size ?? 0), 0))}`, `${list.length} apps, ${sizeText(list.reduce((sum, a) => sum + (a.size ?? 0), 0))}`) : say(`${list.length} 个应用，正在计算大小`, `${list.length} apps, calculating size`);
  };
  return (
    <View onFileDragEnter={() => over.set(!windows)} onFileDragLeave={() => over.set(false)} onFileDrop={({ uris }) => dropped(uris)} style={{ flex: 1 }}>
      <DeskBar clear title={say("应用管理", "App manager")} note={note()}>
        <SearchBox handle={(node) => (box = node)} label={say("搜索应用，支持拼音", "Search apps")} width={170} value={text()} onChange={text.set} />
        <Segments label={say("显示", "Show")} value={which()} options={[{ value: "all", title: say("全部", "All") }, { value: "idle", title: say("长期未用", "Unused") }, { value: "newer", title: say("有更新", "Updates") }]} onChange={(to) => { which.set(to); sort.set(null); }} />
      </DeskBar>
      <If when={apps()}><Lead old={old()} newer={newer().length} show={(to) => { which.set(to); text.set(""); }} /></If>
      <View style={{ flex: 1, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore }}>
        <View onLayout={({ bounds }) => tight.set(bounds.size.width < 700)} style={{ flex: 1 }}>
          <If when={entries().length} else={<Empty which={which()} text={text()} />}>
            <Head tight={tight()} sort={sorted()} onSort={(by) => sort.set({ by, down: sorted().by === by ? !sorted().down : by === "size" })} />
            <List ref={(node) => (list = node)} each={entries()} keyExtractor={(one) => ("row" in one ? one.row.path : one.group)} estimatedItemSize={46} contentStyle={{ paddingBottom: 12 }} style={{ flex: 1 }}>
              {(entry) => {
                const row = () => (entry() as { row?: Row }).row;
                return (
                  <If when={row()} else={<GroupHead {...(entry() as { group: Group; count: number })} rows={newer()} />}>
                    {(one) => <Line tight={tight()} row={one()} on={picked()?.path === one().path} biggest={biggest()} onPress={() => busyMoving() || (picked()?.path === one().path && !picked()?.clean ? picked.set(null) : pick(one().path))} menu={(at) => menu(one(), at)} />}
                  </If>
                );
              }}
            </List>
          </If>
          <View style={{ height: 42, paddingLeft: 14, paddingRight: 22, gap: 12, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
            <If when={pasts().length} else={<View style={{ width: 0 }} />}><Act bare={false} on={past()} symbol="clock.arrow.circlepath" title={windows ? say(`可以放回 ${pasts().length}`, `Can be put back ${pasts().length}`) : say(`已卸载 ${pasts().length}`, `Uninstalled ${pasts().length}`)} onPress={() => { if (busyMoving()) return; picked.set(null); past.set(!past()); }} /></If>
            <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, textAlign: "right", color: page().sub }}>{!windows && apps() ? say("将应用拖到这里，可查看卸载时会移除的内容", "Drag an app here to see what uninstalling it would remove") : ""}</Text>
          </View>
        </View>
        <If when={past() && pasts().length}><PastList close={() => past.set(false)} back={(one) => perform(() => { done.set(null); return putBack(one); })} /></If>
        <Each of={picked() ? [picked()!] : []} key={(one) => `${one.path} ${one.clean}`}>
          {(one) => <Side path={one().path} row={chosen()} clean={one().clean} go={(to) => picked.set({ path: one().path, clean: to })} close={() => picked.set(null)} gone={(name) => { picked.set(null); done.set(name); }} />}
        </Each>
      </View>
      <If when={done()}>
        {(name) => (
          <View style={{ position: "absolute", left: 20, right: 20, bottom: 54, alignItems: "center", pointerEvents: "box-none" }}>
            <View role="alert" style={{ maxWidth: 640, paddingLeft: 20, paddingRight: 10, height: 46, gap: 10, borderRadius: 23, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.12)}, 0 10px 32px rgba(0, 0, 0, 0.3)` }}>
              <Text style={{ flexShrink: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{!windows ? say(`“${name()}”已卸载，相关文件都在废纸篓中`, `“${name()}” was uninstalled. Its files are in the Trash`) : justNow() ? say(`“${name()}”已卸载，移除的文件和设置可以放回原处`, `“${name()}” was uninstalled. You can put its files and settings back`) : say(`“${name()}”已卸载`, `“${name()}” was uninstalled`)}</Text>
              <If when={justNow()}>{(last) => <Act strong disabled={busyMoving()} title={say("放回原处", "Put back")} onPress={() => perform(() => { done.set(null); return putBack(last()); })} />}</If>
              <Act bare symbol="xmark" title={say("知道了", "Dismiss")} onPress={() => done.set(null)} />
            </View>
          </View>
        )}
      </If>
      <If when={over()}>
        <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, gap: 14, alignItems: "center", justifyContent: "center", pointerEvents: "none", backgroundColor: fade(page().panel, 0.94) }}>
          <Symbol name="square.and.arrow.down" size={44} color={accent()} />
          <Text style={{ fontSize: 20, fontWeight: 700, color: page().text }}>{say("松开以查看将移除的内容", "Drop to see what would be removed")}</Text>
          <Text style={{ fontSize: 13, color: page().sub }}>{say("在你确认之前，不会移动任何文件", "Nothing is moved until you confirm")}</Text>
        </View>
      </If>
    </View>
  );
}

/** winget 全部查完才一起给，中间没有进度可说。 */
const atOnce = () => say("winget 会一次返回全部结果，可能需要一两分钟", "winget returns everything at once, which can take a minute or two");
/** 最上面两句：各说一件现在能做的事，点了就是筛好的表。 */
function Lead(props: { old: { size?: number }[]; newer: number; show: (which: Which) => void }) {
  const size = () => props.old.reduce((sum, a) => sum + (a.size ?? 0), 0);
  const Fact = (one: { title: string; note: string; press?: () => void; children?: any }) => (
    <View style={{ flex: 1, minHeight: 62, paddingHorizontal: 12, gap: 14, flexDirection: "row", alignItems: "center" }}>
      <View role={one.press ? "button" : undefined} accessibilityLabel={one.press ? one.title : undefined} onPress={one.press} hoverStyle={one.press ? { opacity: 0.7 } : undefined} style={{ flexShrink: 1, gap: 3 }}>
        <View style={{ gap: 7, flexDirection: "row", alignItems: "center" }}>
          <Text style={{ flexShrink: 1, fontSize: 18, lineHeight: 24, fontWeight: 700, numberOfLines: 1, color: page().text }}>{one.title}</Text>
          <If when={one.press}><Symbol name="chevron.right" size={11} color={accent()} /></If>
        </View>
        <Text style={{ ...small(), numberOfLines: 1 }}>{one.note}</Text>
      </View>
      {one.children}
    </View>
  );
  const asked = () => Object.keys(updates()).length;
  return (
    <View style={{ paddingHorizontal: 10, paddingBottom: 12, flexDirection: "row", alignItems: "center" }}>
      <If when={props.old.length} else={<Fact title={say("没有长期未用的应用", "No unused apps")} note={say("最近半年内都打开过", "You’ve opened them all in the last six months")} />}>
        <Fact
          title={say(`${props.old.length} 个应用半年未打开`, `${props.old.length} unopened for 6 months`)}
          note={measured() ? say(`共占用 ${sizeText(size())}，不需要的可以卸载`, `${sizeText(size())} in all. Uninstall what you don’t need`) : say("正在计算占用空间", "Calculating how much space they use")}
          press={() => props.show("idle")}
        />
      </If>
      <>
        <View style={{ width: 1, height: 38, backgroundColor: page().shore }} />
        <If when={checking()} else={
          <Fact title={say("尚未检查更新", "Updates not checked")} note={say("仅检查，不会自动安装", "Checks only, never installs")}><Act title={say("立即检查", "Check now")} onPress={check} /></Fact>
        }>
          {(now) => (
            <If when={now().done} else={<Fact title={say("正在检查更新", "Checking for updates")} note={windows ? atOnce() : say(`已检查 ${asked()} 个，共 ${now().count} 个`, `${asked()} of ${now().count} checked`)} />}>
              <If when={!now().problem} else={<Fact title={say("未能完成检查", "Couldn’t finish checking")} note={now().problem}><Act title={say("重新检查", "Check again")} onPress={check} /></Fact>}>
                <Fact title={props.newer ? say(`${props.newer} 个应用有更新`, `${props.newer} can be updated`) : say("没有可用的更新", "No updates found")} note={now().at ? say(`检查时间：${clockOf(now().at!)}`, `Checked ${clockOf(now().at!)}`) : ""} press={() => props.show("newer")}>
                  <Act bare symbol="arrow.clockwise" title={say("重新检查", "Check again")} onPress={check} />
                </Fact>
              </If>
            </If>
          )}
        </If>
      </>
    </View>
  );
}

const WIDE = { version: 188, size: 150, used: 84 };
const sizeWide = (tight: boolean) => (tight ? 72 : WIDE.size);
/** 点哪一列的名字就按哪一列排，再点反过来。 */
function Head(props: { tight: boolean; sort: { by: By; down: boolean }; onSort: (by: By) => void }) {
  const cell = (by: By, title: () => string, width?: () => number) => (
    <View role="button" accessibilityLabel={say(`按${title()}排序`, `Sort by ${title()}`)} accessibilityState={{ pressed: props.sort.by === by }} onPress={() => props.onSort(by)} hoverStyle={{ opacity: 0.7 }} style={{ width: width?.(), flex: width ? undefined : 1, height: 30, gap: 4, flexDirection: "row", alignItems: "center" }}>
      <Text style={{ fontSize: 12, fontWeight: props.sort.by === by ? 600 : 400, color: props.sort.by === by ? page().text : page().sub }}>{title()}</Text>
      <If when={props.sort.by === by}><Symbol name={props.sort.down ? "chevron.down" : "chevron.up"} size={8} color={page().text} /></If>
    </View>
  );
  return (
    <View style={{ paddingHorizontal: 22, gap: 12, flexDirection: "row" }}>
      {cell("name", () => say("应用", "App"))}
      <Text style={{ width: WIDE.version, height: 30, lineHeight: 30, fontSize: 12, color: page().sub }}>{say("版本", "Version")}</Text>
      {cell("size", () => say("占用", "Size"), () => sizeWide(props.tight))}
      {cell("used", () => say("上次使用", "Last used"), () => WIDE.used)}
    </View>
  );
}

/** “有新版本”那页一段一段的名字。没问成和没有地方可查是两回事，分开说。 */
function GroupHead(props: { group: Group; count: number; rows: Row[] }) {
  const words: Record<Group, () => [string, string]> = {
    newer: () => [say("有更新", "Can be updated"), ""],
    unlike: () => [say("无法判断", "Can’t tell"), say("公布的版本号与应用自身的编号方式不同，无法比较新旧", "The published version and the app’s own use different numbering, so they can’t be compared")],
    failed: () => [say("检查失败", "Check failed"), say("网络未连接或服务器繁忙，请稍后重试", "You’re offline or the server is busy. Try again later")],
    none: () => [say("无法检查", "Can’t check"), windows ? say("请在应用内或微软商店中检查更新", "Look for updates inside the app itself or in Microsoft Store") : say("请在应用内检查更新", "Look for updates inside the app itself")],
    skipped: () => [say("已跳过", "Skipped"), ""],
  };
  const line = () => (props.group !== "newer" ? "" : windows ? wingetLine(props.rows) : brewLine(props.rows));
  return (
    <View style={{ minHeight: 40, paddingLeft: 22, paddingRight: 16, paddingTop: props.group === "newer" ? 0 : 12, gap: 10, flexDirection: "row", alignItems: "center" }}>
      <Text role="header" style={{ flexShrink: 0, fontSize: 13, fontWeight: 600, color: page().text }}>{`${words[props.group]()[0]} ${props.count}`}</Text>
      <Text style={{ flex: 1, ...small(), numberOfLines: 1 }}>{words[props.group]()[1]}</Text>
      <If when={line()}><Act symbol="doc.on.doc" title={windows ? say("复制全部更新命令", "Copy command for all") : say("复制全部 Homebrew 更新命令", "Copy all Homebrew commands")} onPress={() => perform(() => copyText(line()))} /></If>
      <If when={props.group === "failed"}><Act title={say("重新检查", "Check again")} disabled={busyChecking()} onPress={check} /></If>
    </View>
  );
}

function Line(props: { tight: boolean; row: Row; on: boolean; biggest: number; onPress: () => void; menu: (at: Point) => void }) {
  const row = () => props.row;
  const found = () => {
    const { update } = row();
    if (!update?.found || isIgnored(row(), quiet())) return undefined;
    return hasNewer(row(), quiet()) ? { text: update.found, newer: true } : update.state === "unlike" ? { text: say(`已公布 ${update.found}`, `Listed ${update.found}`), newer: false } : undefined;
  };
  return (
    <View role="button" accessibilityLabel={row().name} accessibilityState={{ pressed: props.on }} onPress={props.onPress} onContextMenu={({ pagePosition }) => props.menu(pagePosition)} hoverStyle={{ backgroundColor: fade(page().text, 0.05) }} style={{ height: 46, marginHorizontal: 10, paddingHorizontal: 12, gap: 12, borderRadius: 10, flexDirection: "row", alignItems: "center", backgroundColor: props.on ? fade(accent(), 0.16) : "transparent" }}>
      <View style={{ flex: 1, gap: 11, flexDirection: "row", alignItems: "center" }}>
        <If when={row().icon} else={<View style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}><Symbol name={row().path.startsWith("brew:") ? "terminal" : "app.dashed"} size={18} /></View>}>{(src) => <Image src={src()} style={{ width: 28, height: 28 }} accessibilityLabel="" />}</If>
        <View style={{ flexShrink: 1 }}>
          <Text style={{ fontSize: 13, fontWeight: 500, numberOfLines: 1, color: page().text }}>{row().name}</Text>
          <If when={row().running || row().id === undefined}><Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{row().running ? say("已打开", "Open now") : windows ? say("winget 程序包", "winget package") : say("命令行程序", "Command-line")}</Text></If>
        </View>
      </View>
      <View style={{ width: WIDE.version, gap: 8, flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flexShrink: 1, fontSize: 12, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{row().version}</Text>
        <If when={found()}>
          {(one) => (
            <View style={{ flexShrink: 0, maxWidth: 116, gap: 4, flexDirection: "row", alignItems: "center" }}>
              <If when={one().newer}><Symbol name="arrow.up.circle.fill" size={11} color={accent()} /></If>
              <Text accessibilityLabel={one().newer ? say(`有新版本 ${one().text}`, `Version ${one().text} is available`) : one().text} style={{ flexShrink: 1, fontSize: 12, fontWeight: one().newer ? 600 : 400, numberOfLines: 1, fontVariant: ["tabular-nums"], color: one().newer ? accent() : page().sub }}>{one().text}</Text>
            </View>
          )}
        </If>
      </View>
      <View style={{ width: sizeWide(props.tight), gap: 9, flexDirection: "row", alignItems: "center" }}>
        <If when={row().size !== undefined} else={<Text style={{ fontSize: 12, color: page().sub }}>{row().id === undefined ? "" : measured() ? say("未知", "Unknown") : say("正在计算", "Calculating")}</Text>}>
          <If when={!props.tight}><View style={{ width: 64, height: 5, borderRadius: 3, overflow: "hidden", backgroundColor: fade(page().text, 0.09) }}><View style={{ height: 5, width: `${Math.max(2, (100 * (row().size ?? 0)) / props.biggest)}%`, borderRadius: 3, backgroundColor: accent() }} /></View></If>
          <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().text }}>{sizeText(row().size ?? 0)}</Text>
        </If>
      </View>
      <Text style={{ width: WIDE.used, fontSize: 12, numberOfLines: 1, color: page().sub }}>{row().id === undefined ? "" : ago(row().used) || say("没有记录", "Unknown")}</Text>
    </View>
  );
}

function Empty(props: { which: Which; text: string }) {
  const none = () => say("不显示系统自带的应用", "Apps that came with macOS aren’t listed");
  return (
    <If when={apps()} else={
      <If when={trouble()} else={<Nothing symbol="square.grid.2x2" title={say("正在读取应用列表…", "Reading your apps…")} />}>
        {(why) => <Nothing symbol="exclamationmark.triangle" title={say("无法读取应用列表", "Couldn’t read your apps")} note={why()}><Act title={say("重试", "Try again")} onPress={load} /></Nothing>}
      </If>
    }>
      <If when={!props.text} else={<Nothing symbol="magnifyingglass" title={say(`未找到“${props.text}”`, `No results for “${props.text}”`)} note={none()} />}>
        <If when={props.which === "all"}><Nothing symbol="square.grid.2x2" title={say("没有另外安装的应用", "No installed apps")} note={none()} /></If>
        <If when={props.which === "idle"}><Nothing symbol="checkmark.seal" title={say("没有长期未用的应用", "No unused apps")} note={say("最近半年内都打开过。系统没有使用记录的应用不计算在内。", "You’ve opened them all in the last six months. Apps macOS has no record for aren’t counted.")} /></If>
        <If when={props.which === "newer"}>
          <If when={checking()} else={
            <Nothing symbol="arrow.down.app" title={say("尚未检查更新", "Updates not checked")} note={windows ? say("将通过 winget 查询。仅检查，不会自动安装。", "Checks with winget. It never installs anything.") : say("将查询 App Store、应用自带的更新地址、Homebrew 和 GitHub。仅检查，不会自动安装。", "Checks the App Store, each app’s own update address, Homebrew and GitHub. It never installs anything.")}>
              <Act strong title={say("检查更新", "Check for updates")} onPress={check} />
            </Nothing>
          }>
            <If when={!busyChecking()} else={<Nothing symbol="arrow.down.app" title={say("正在检查更新…", "Checking for updates…")} note={windows ? atOnce() : say("发现更新后会立即显示在这里", "Apps with a newer version show up here as they’re found")} />}>
              <If when={!checking()?.problem} else={<Nothing symbol="wifi.exclamationmark" title={say("未能完成检查", "Couldn’t finish checking")} note={checking()?.problem}><Act title={say("重新检查", "Check again")} onPress={check} /></Nothing>}>
                <Nothing symbol="checkmark.seal" title={say("没有可用的更新", "No updates found")} />
              </If>
            </If>
          </If>
        </If>
      </If>
    </If>
  );
}

/** 右边：选中的这一个。先是它的情况，点了卸载换成要删的清单。 */
function Side(props: { path: string; row?: Row; clean: boolean; go: (clean: boolean) => void; close: () => void; gone: (name: string) => void }) {
  // 卸载时表里可能先没了它，名字和图标还留着
  let last = untracked(() => props.row);
  const row = () => (last = props.row ?? last);
  const big = resource(() => (isLoose(props.path) ? Promise.resolve("") : bigIcon(props.path)));
  return (
    <View style={{ width: 336, backgroundColor: page().water, borderLeftWidth: 1, borderColor: page().shore }}>
      <If when={row()} else={<Nothing symbol="app.dashed" title={apps() ? say("这个应用已不存在", "This app no longer exists") : say("正在读取…", "Reading…")}><If when={apps()}><Act title={say("关闭", "Close")} onPress={props.close} /></If></Nothing>}>
        {(app) => (
          <View style={{ flex: 1 }}>
            <View style={{ paddingTop: 16, paddingHorizontal: 18, paddingBottom: 12, gap: 12, flexDirection: "row", alignItems: "center" }}>
              <If when={big() || app().icon} else={<View style={{ width: 48, height: 48, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: page().selected }}><Symbol name="terminal" size={22} color={page().text} /></View>}>{(src) => <Image src={src()} style={{ width: 48, height: 48 }} accessibilityLabel="" />}</If>
              <View style={{ flex: 1, gap: 2 }}>
                <Text role="header" style={{ fontSize: 16, lineHeight: 20, fontWeight: 700, numberOfLines: 2, color: page().text }}>{app().name}</Text>
                <Text style={{ ...small(), numberOfLines: 1 }}>{[app().version, app().running ? say("已打开", "open now") : ""].filter(Boolean).join(say("，", ", "))}</Text>
              </View>
              <Act bare symbol="xmark" disabled={busyMoving()} title={say("关闭", "Close")} onPress={props.close} />
            </View>
            <If when={props.clean && app().id !== undefined} else={<About row={app()} clean={() => props.go(true)} />}><PlanList row={app()} back={() => props.go(false)} gone={() => props.gone(app().name)} /></If>
          </View>
        )}
      </If>
    </View>
  );
}

function About(props: { row: Row; clean: () => void }) {
  const row = () => props.row;
  const fact = (name: () => string, value: () => string) => <View style={{ minHeight: 28, gap: 12, flexDirection: "row", alignItems: "center" }}><Text style={{ width: 58, ...small() }}>{name()}</Text><Text style={{ flex: 1, fontSize: 13, numberOfLines: 2, userSelect: "text", color: page().text }}>{value()}</Text></View>;
  const words = (u: Update): [string, string?] => {
    if (isIgnored(row(), quiet())) return [say("已忽略此应用的更新", "Updates for this app are ignored")];
    if (u.state === "newer") return isSkipped(row(), quiet()) ? [say(`已跳过版本 ${u.found}`, `Version ${u.found} is skipped`)] : [say(`可以更新到 ${u.found}`, `Version ${u.found} is available`), say(`来源：${fromOf(u)}`, `Source: ${fromOf(u)}`)];
    if (u.state === "unlike") return [say("无法判断是否有更新", "Can’t tell if there’s an update"), say(`来源（${fromOf(u)}）公布的是 ${u.found}，已安装的是 ${row().version}，编号方式不同`, `Listed version: ${u.found} (${fromOf(u)}). Installed: ${row().version}. They use different numbering`)];
    if (u.state === "failed") return [say("检查失败", "Check failed"), say("网络未连接或服务器繁忙，请稍后重试", "You’re offline or the server is busy. Try again later")];
    if (u.state === "none") return [say("无法检查更新", "Can’t check for updates"), windows && u.from === "store" ? say("请在微软商店中检查更新", "Look for updates in Microsoft Store") : say("请在应用内检查更新", "Look for updates inside the app itself")];
    return [say("已是最新版本", "Up to date"), say(`来源：${fromOf(u)}`, `Source: ${fromOf(u)}`)];
  };
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 18, paddingBottom: 20, gap: 16 }}>
        <View style={{ padding: 14, gap: 10, borderRadius: 14, backgroundColor: fade(accent(), hasNewer(row(), quiet()) ? 0.14 : 0.06) }}>
          <If when={row().update} else={
            <><Text style={{ fontSize: 13, color: page().text }}>{busyChecking() ? say("正在检查更新…", "Checking for updates…") : say("尚未检查更新", "Updates not checked")}</Text><If when={!busyChecking()}><View style={{ alignItems: "flex-start" }}><Act title={say("立即检查", "Check now")} onPress={check} /></View></If></>
          }>
            {(update) => (
              <>
                <View style={{ gap: 3 }}>
                  <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, color: page().text }}>{words(update())[0]}</Text>
                  <If when={words(update())[1]}>{(more) => <Text style={small()}>{more()}</Text>}</If>
                </View>
                <If when={update().signer}>
                  <View style={{ gap: 8, flexDirection: "row" }}><View style={{ paddingTop: 2 }}><Symbol name="exclamationmark.triangle.fill" size={12} color={accent()} /></View><Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().text }}>{say("开发者签名与上次检查时不同。如果不是你自己更换的，请先到官网核实再更新。", "It’s signed by a different developer than last time. If you didn’t change it yourself, check the official site before updating.")}</Text></View>
                </If>
                <If when={update().go?.copy && hasNewer(row(), quiet()) && update().go?.copy}>{(command) => <Text style={{ fontSize: 12, lineHeight: 17, fontFamily: "ui-monospace", userSelect: "text", color: page().sub }}>{command()}</Text>}</If>
                <View style={{ gap: 8, flexDirection: "row", flexWrap: "wrap" }}>
                  <If when={wayTo(update(), row().id)}>{(way) => <Act strong={hasNewer(row(), quiet())} symbol={way().symbol} title={way().title} onPress={() => perform(way().run)} />}</If>
                  <If when={hasNewer(row(), quiet())}><Act title={say("跳过此版本", "Skip this version")} onPress={() => skip(row().path, update().found)} /></If>
                  <If when={isIgnored(row(), quiet())} else={<If when={isSkipped(row(), quiet())}><Act title={say("取消跳过", "Stop skipping")} onPress={() => skip(row().path)} /></If>}><Act title={say("取消忽略更新", "Stop ignoring updates")} onPress={() => ignore(row().id!, false)} /></If>
                </View>
              </>
            )}
          </If>
        </View>
        <If when={row().id !== undefined}>
          <View>
            {fact(() => say("占用", "Size"), () => (row().size === undefined ? say("未知", "Unknown") : sizeText(row().size!)))}
            {fact(() => say("上次使用", "Last used"), () => (row().running ? say("已打开", "Open now") : ago(row().used) || say("没有记录", "Unknown")))}
            {fact(() => say("来源", "Source"), () => (row().by === "store" ? storeName() : row().by === "brew" ? "Homebrew" : say("自行下载", "Downloaded")))}
            {fact(() => say("位置", "Where"), () => row().path)}
          </View>
          <View style={{ gap: 8 }}>
            <View style={{ gap: 8, flexDirection: "row", flexWrap: "wrap" }}>
              <Act symbol="trash" title={say("卸载…", "Uninstall…")} onPress={props.clean} />
              <If when={isFile(row().path)}><Act symbol="folder" title={say("在访达中显示", "Show in Finder")} onPress={() => perform(() => files.reveal(row().path))} /></If>
            </View>
            <Text style={small()}>{windows ? say("先列出将移除的内容，确认后才会开始卸载", "You’ll see what would be removed first. Nothing is removed until you confirm") : say("先列出将移除的内容，确认后才会移动", "You’ll see what would be removed first. Nothing is moved until you confirm")}</Text>
          </View>
        </If>
      </View>
    </Scroll>
  );
}

function Prefs(props: { back: () => void }) {
  keymap.bind("escape", props.back, here);
  return (
    <View style={{ flex: 1 }}>
      <TitleBar style={{ height: BAR, paddingLeft: 98, paddingRight: 16, gap: 10, alignItems: "center" }}>
        <Act bare symbol="chevron.left" title={say("返回应用列表", "Back to the apps")} onPress={props.back} />
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{say("应用管理设置", "App manager settings")}</Text>
        <Act title={say("权限和卸载", "Permissions and uninstall")} symbol="arrow.up.forward" onPress={openInAtlas} />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 28, gap: 24 }}>
          <Looks width={118} />
          <SettingGroup title={say("更新", "Updates")}>
            <SettingRow title={say("打开窗口时检查更新", "Check when the window opens")} note={windows ? say("关闭时只在你点击后检查，结果保留一天。检查时，winget 会联网下载微软的公开清单和应用的版本信息。", "When off, it checks only when you ask and keeps the results for a day. When checking, winget goes online to download Microsoft’s public list and version details for your apps.") : say("关闭时只在你点击后检查，结果保留一天。检查时会将 App Store 应用的编号发送给苹果，并查询各应用自带的更新地址。Homebrew 的清单是整份下载的，不会透露你安装了哪些应用。", "When off, it checks only when you ask and keeps the results for a day. Checking sends the identifiers of your App Store apps to Apple and contacts each app’s own update address. Homebrew’s list is downloaded whole, so it never learns what you have installed.")}>
              <Toggle bare label={say("打开窗口时检查更新", "Check when the window opens")} value={setting("check") === true} onChange={(on) => void saveSetting("check", on)} />
            </SettingRow>
            <View style={{ paddingVertical: 11, gap: 9 }}>
              <Text style={{ fontSize: 13, color: page().text }}>{say("忽略这些应用的更新", "Ignore updates for these apps")}</Text>
              <AppsSetting id="ignore" label={say("忽略这些应用的更新", "Ignore updates for these apps")} />
            </View>
          </SettingGroup>
          <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
        </View>
      </Scroll>
    </View>
  );
}
