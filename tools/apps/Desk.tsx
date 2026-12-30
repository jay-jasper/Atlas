// 应用管理的大窗口。第一眼是两句能点的话：多少个很久没用、多少个有新版本。下面是表，点一行右边就是它。
import { accent, Act, AppsSetting, BAR, Desk, DeskBar, fade, files, Looks, Nothing, openInAtlas, copyText, page, perform, program, say, saveSetting, SearchBox, Segments, setting, SettingGroup, SettingRow, Shortcuts, Symbol, toast, Toggle } from "atlas-sdk";
import { cleanup, computed, effect, Image, type InputRef, keymap, List, type ListRef, type Point, resource, Scroll, signal, Text, untracked, View } from "nsh";
import { AlertDialog, TitleBar } from "nsh/base";
import { Menu } from "nsh/desktop";
import { here as paths } from "../shared/paths";
import { sizeText } from "../shared/units";
import { ago, brewLine, type By, clockOf, type Entry, type Group, grouped, hasNewer, idle, isIgnored, isSkipped, merge, type Row, rows, type Update, type Which } from "./list";
import { PastList, PlanList } from "./Remove";
import { apps, busyChecking, busyMoving, check, checking, lastCheck, load, measured, pasts, putBack, quiet, skip, stopChecking, trouble, updates, wayTo } from "./store";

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
      title: say(`把“${last.name}”放回去？`, `Put “${last.name}” back?`), description: say(`${clockOf(last.at)}卸的，${last.left} 项还在废纸篓里`, `Uninstalled ${clockOf(last.at)}. ${last.left} items are still in the Trash`), closeOnEscape: true,
      actions: [{ id: "no", label: say("取消", "Cancel"), role: "cancel" }, { id: "yes", label: say("放回去", "Put back") }],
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
    const way = update && wayTo(update);
    const real = row.id !== undefined;
    void Menu.popup([
      real && { label: say("在访达里显示", "Show in Finder"), symbol: "folder", onSelect: () => void perform(() => files.reveal(row.path)) },
      way && { label: way.title, symbol: way.symbol, onSelect: () => void perform(way.run) },
      real && !way && { label: say("打开", "Open"), symbol: "arrow.up.forward.app", onSelect: () => void perform(() => program.run("updates", ["open", "launch", row.path])) },
      hasNewer(row, quiet()) && { label: say("这一版不提醒", "Skip this version"), symbol: "bell.slash", onSelect: () => skip(row.path, update!.found) },
      real && !isIgnored(row, quiet()) && { label: say("不看它的更新", "Ignore its updates"), symbol: "eye.slash", onSelect: () => void ignore(row.id!, true) },
      real && { type: "separator" as const },
      real && { label: say("卸载…", "Uninstall…"), symbol: "trash", onSelect: () => void clean(row) },
    ], at);
  };
  const dropped = (uris: string[]) => {
    over.set(false);
    const path = uris.map(paths.pathOf).map((one) => one.replace(/\/$/, "")).find((one) => one.endsWith(".app"));
    if (!path || busyMoving()) return;
    if (apps()?.some((a) => a.path === path)) pick(path, true);
    else toast(say("只能卸“应用程序”文件夹里的应用", "Only apps in the Applications folder can be uninstalled here"), true);
  };
  const note = () => {
    const list = apps();
    return !list ? "" : measured() ? say(`${list.length} 个，一共 ${sizeText(list.reduce((sum, a) => sum + (a.size ?? 0), 0))}`, `${list.length} apps, ${sizeText(list.reduce((sum, a) => sum + (a.size ?? 0), 0))}`) : say(`${list.length} 个，正在量大小`, `${list.length} apps, measuring`);
  };
  return (
    <View onFileDragEnter={() => over.set(true)} onFileDragLeave={() => over.set(false)} onFileDrop={({ uris }) => dropped(uris)} style={{ flex: 1 }}>
      <DeskBar clear title={say("应用管理", "App manager")} note={note()}>
        <SearchBox handle={(node) => (box = node)} label={say("找应用，能打拼音", "Find an app")} width={170} value={text()} onChange={text.set} />
        <Segments label={say("看哪些", "Show")} value={which()} options={[{ value: "all", title: say("全部", "All") }, { value: "idle", title: say("很久没用", "Unused") }, { value: "newer", title: say("有新版本", "Updates") }]} onChange={(to) => { which.set(to); sort.set(null); }} />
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
            <If when={pasts().length} else={<View style={{ width: 0 }} />}><Act bare={false} on={past()} symbol="clock.arrow.circlepath" title={say(`卸过的 ${pasts().length}`, `Uninstalled ${pasts().length}`)} onPress={() => { if (busyMoving()) return; picked.set(null); past.set(!past()); }} /></If>
            <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, textAlign: "right", color: page().sub }}>{apps() ? say("把应用拖进来，就能看卸它会清掉什么", "Drag an app in to see what uninstalling it would remove") : ""}</Text>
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
              <Text style={{ flexShrink: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{say(`“${name()}”卸载好了，都在废纸篓里`, `“${name()}” is uninstalled. It’s all in the Trash`)}</Text>
              <If when={pasts()[0]}>{(last) => <Act strong disabled={busyMoving()} title={say("放回去", "Put back")} onPress={() => perform(() => { done.set(null); return putBack(last()); })} />}</If>
              <Act bare symbol="xmark" title={say("知道了", "Dismiss")} onPress={() => done.set(null)} />
            </View>
          </View>
        )}
      </If>
      <If when={over()}>
        <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, gap: 14, alignItems: "center", justifyContent: "center", pointerEvents: "none", backgroundColor: fade(page().panel, 0.94) }}>
          <Symbol name="square.and.arrow.down" size={44} color={accent()} />
          <Text style={{ fontSize: 20, fontWeight: 700, color: page().text }}>{say("松手，看看会清掉什么", "Drop to see what would be removed")}</Text>
          <Text style={{ fontSize: 13, color: page().sub }}>{say("你点头以前什么都不动", "Nothing is touched until you agree")}</Text>
        </View>
      </If>
    </View>
  );
}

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
      <If when={props.old.length} else={<Fact title={say("装的都在用", "You use everything you have")} note={say("没有半年没开过的", "Nothing has sat unopened for six months")} />}>
        <Fact
          title={say(`${props.old.length} 个半年没开过`, `${props.old.length} unopened for 6 months`)}
          note={measured() ? say(`一共占 ${sizeText(size())}，用不着就卸掉`, `${sizeText(size())} in all. Uninstall what you don’t need`) : say("正在量占了多大", "Measuring how much they take")}
          press={() => props.show("idle")}
        />
      </If>
      <View style={{ width: 1, height: 38, backgroundColor: page().shore }} />
      <If when={checking()} else={
        <Fact title={say("还没查新版本", "Updates not checked")} note={say("只查，不替你装", "It only checks, never installs")}><Act title={say("查一下", "Check now")} onPress={check} /></Fact>
      }>
        {(now) => (
          <If when={now().done} else={<Fact title={say("正在查新版本", "Checking for updates")} note={say(`问了 ${asked()} 个，一共 ${now().count} 个`, `${asked()} of ${now().count} asked`)} />}>
            <If when={!now().problem} else={<Fact title={say("没查成", "The check didn’t finish")} note={now().problem}><Act title={say("再查一遍", "Check again")} onPress={check} /></Fact>}>
              <Fact title={props.newer ? say(`${props.newer} 个有新版本`, `${props.newer} can be updated`) : say("没有发现新版本", "Nothing newer found")} note={now().at ? say(`${clockOf(now().at!)}查的`, `Checked ${clockOf(now().at!)}`) : ""} press={() => props.show("newer")}>
                <Act bare symbol="arrow.clockwise" title={say("再查一遍", "Check again")} onPress={check} />
              </Fact>
            </If>
          </If>
        )}
      </If>
    </View>
  );
}

const WIDE = { version: 188, size: 150, used: 84 };
const sizeWide = (tight: boolean) => (tight ? 72 : WIDE.size);
/** 点哪一列的名字就按哪一列排，再点反过来。 */
function Head(props: { tight: boolean; sort: { by: By; down: boolean }; onSort: (by: By) => void }) {
  const cell = (by: By, title: () => string, width?: () => number) => (
    <View role="button" accessibilityLabel={say(`按${title()}排`, `Sort by ${title()}`)} accessibilityState={{ pressed: props.sort.by === by }} onPress={() => props.onSort(by)} hoverStyle={{ opacity: 0.7 }} style={{ width: width?.(), flex: width ? undefined : 1, height: 30, gap: 4, flexDirection: "row", alignItems: "center" }}>
      <Text style={{ fontSize: 12, fontWeight: props.sort.by === by ? 600 : 400, color: props.sort.by === by ? page().text : page().sub }}>{title()}</Text>
      <If when={props.sort.by === by}><Symbol name={props.sort.down ? "chevron.down" : "chevron.up"} size={8} color={page().text} /></If>
    </View>
  );
  return (
    <View style={{ paddingHorizontal: 22, gap: 12, flexDirection: "row" }}>
      {cell("name", () => say("应用", "App"))}
      <Text style={{ width: WIDE.version, height: 30, lineHeight: 30, fontSize: 12, color: page().sub }}>{say("版本", "Version")}</Text>
      {cell("size", () => say("占用", "Size"), () => sizeWide(props.tight))}
      {cell("used", () => say("上次用", "Last used"), () => WIDE.used)}
    </View>
  );
}

/** “有新版本”那页一段一段的名字。没问成和没有地方可查是两回事，分开说。 */
function GroupHead(props: { group: Group; count: number; rows: Row[] }) {
  const words: Record<Group, () => [string, string]> = {
    newer: () => [say("有新版本", "Can be updated"), ""],
    unlike: () => [say("说不准", "Can’t tell"), say("公布的版本号和应用自己写的不是一种编号，比不出新旧", "The published number and the app’s own aren’t the same kind, so they can’t be compared")],
    failed: () => [say("没问成", "No answer"), say("没有网，或者对方太忙，过会儿再问", "Offline or too busy. Try again later")],
    none: () => [say("没有地方可查", "Nowhere to check"), say("要到它们自己里面看", "Look inside the app itself")],
    skipped: () => [say("说过不提醒的", "Skipped"), ""],
  };
  const line = () => (props.group === "newer" ? brewLine(props.rows) : "");
  return (
    <View style={{ minHeight: 40, paddingLeft: 22, paddingRight: 16, paddingTop: props.group === "newer" ? 0 : 12, gap: 10, flexDirection: "row", alignItems: "center" }}>
      <Text role="header" style={{ flexShrink: 0, fontSize: 13, fontWeight: 600, color: page().text }}>{`${words[props.group]()[0]} ${props.count}`}</Text>
      <Text style={{ flex: 1, ...small(), numberOfLines: 1 }}>{words[props.group]()[1]}</Text>
      <If when={line()}><Act symbol="doc.on.doc" title={say("复制全部 Homebrew 更新命令", "Copy all Homebrew commands")} onPress={() => perform(() => copyText(line()))} /></If>
      <If when={props.group === "failed"}><Act title={say("再问一次", "Ask again")} disabled={busyChecking()} onPress={check} /></If>
    </View>
  );
}

function Line(props: { tight: boolean; row: Row; on: boolean; biggest: number; onPress: () => void; menu: (at: Point) => void }) {
  const row = () => props.row;
  const found = () => {
    const { update } = row();
    if (!update?.found || isIgnored(row(), quiet())) return undefined;
    return hasNewer(row(), quiet()) ? { text: update.found, newer: true } : update.state === "unlike" ? { text: say(`公布 ${update.found}`, `Listed ${update.found}`), newer: false } : undefined;
  };
  return (
    <View role="button" accessibilityLabel={row().name} accessibilityState={{ pressed: props.on }} onPress={props.onPress} onContextMenu={({ pagePosition }) => props.menu(pagePosition)} hoverStyle={{ backgroundColor: fade(page().text, 0.05) }} style={{ height: 46, marginHorizontal: 10, paddingHorizontal: 12, gap: 12, borderRadius: 10, flexDirection: "row", alignItems: "center", backgroundColor: props.on ? fade(accent(), 0.16) : "transparent" }}>
      <View style={{ flex: 1, gap: 11, flexDirection: "row", alignItems: "center" }}>
        <If when={row().icon} else={<View style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}><Symbol name={row().id === undefined ? "terminal" : "app.dashed"} size={18} /></View>}>{(src) => <Image src={src()} style={{ width: 28, height: 28 }} accessibilityLabel="" />}</If>
        <View style={{ flexShrink: 1 }}>
          <Text style={{ fontSize: 13, fontWeight: 500, numberOfLines: 1, color: page().text }}>{row().name}</Text>
          <If when={row().running || row().id === undefined}><Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{row().running ? say("开着", "Open now") : say("命令行程序", "Command-line")}</Text></If>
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
        <If when={row().size !== undefined} else={<Text style={{ fontSize: 12, color: page().sub }}>{row().id === undefined ? "" : measured() ? say("量不到", "Unknown") : say("正在量", "Measuring")}</Text>}>
          <If when={!props.tight}><View style={{ width: 64, height: 5, borderRadius: 3, overflow: "hidden", backgroundColor: fade(page().text, 0.09) }}><View style={{ height: 5, width: `${Math.max(2, (100 * (row().size ?? 0)) / props.biggest)}%`, borderRadius: 3, backgroundColor: accent() }} /></View></If>
          <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().text }}>{sizeText(row().size ?? 0)}</Text>
        </If>
      </View>
      <Text style={{ width: WIDE.used, fontSize: 12, numberOfLines: 1, color: page().sub }}>{row().id === undefined ? "" : ago(row().used) || say("没有记录", "Unknown")}</Text>
    </View>
  );
}

function Empty(props: { which: Which; text: string }) {
  const none = () => say("系统自带的应用不在这里", "Apps that came with macOS aren’t listed");
  return (
    <If when={apps()} else={
      <If when={trouble()} else={<Nothing symbol="square.grid.2x2" title={say("正在看装了哪些应用…", "Looking at your apps…")} />}>
        {(why) => <Nothing symbol="exclamationmark.triangle" title={say("读不到装了哪些应用", "Couldn’t read your apps")} note={why()}><Act title={say("再试一次", "Try again")} onPress={load} /></Nothing>}
      </If>
    }>
      <If when={!props.text} else={<Nothing symbol="magnifyingglass" title={say(`没有“${props.text}”`, `No results for “${props.text}”`)} note={none()} />}>
        <If when={props.which === "all"}><Nothing symbol="square.grid.2x2" title={say("没有自己装的应用", "No installed apps")} note={none()} /></If>
        <If when={props.which === "idle"}><Nothing symbol="checkmark.seal" title={say("装的都在用", "You use everything you have")} note={say("没有半年没开过的。系统没有记录的应用不算在内", "Nothing has sat unopened for six months. Apps macOS has no record for aren’t counted")} /></If>
        <If when={props.which === "newer"}>
          <If when={checking()} else={
            <Nothing symbol="arrow.down.app" title={say("还没查过新版本", "Not checked yet")} note={say("会问 App Store、应用自己的更新地址、Homebrew 和 GitHub。只查，不替你装", "Asks the App Store, each app’s own update address, Homebrew and GitHub. It only checks, never installs")}>
              <Act strong title={say("查新版本", "Check for updates")} onPress={check} />
            </Nothing>
          }>
            <If when={!busyChecking()} else={<Nothing symbol="arrow.down.app" title={say("正在一个个问…", "Asking around…")} note={say("查到有新版本的，马上出现在这里", "Apps with a newer version show up here as they’re found")} />}>
              <If when={!checking()?.problem} else={<Nothing symbol="wifi.exclamationmark" title={say("没查成", "The check didn’t finish")} note={checking()?.problem}><Act title={say("再查一遍", "Check again")} onPress={check} /></Nothing>}>
                <Nothing symbol="checkmark.seal" title={say("没有发现更新的版本", "Nothing newer was found")} />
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
  const big = resource(() => (props.path.startsWith("brew:") ? Promise.resolve("") : program.json<string>("appclean", ["icon", props.path])));
  return (
    <View style={{ width: 336, backgroundColor: page().water, borderLeftWidth: 1, borderColor: page().shore }}>
      <If when={row()} else={<Nothing symbol="app.dashed" title={apps() ? say("找不到这个应用了", "That app is gone") : say("正在读…", "Reading…")}><If when={apps()}><Act title={say("关上", "Close")} onPress={props.close} /></If></Nothing>}>
        {(app) => (
          <View style={{ flex: 1 }}>
            <View style={{ paddingTop: 16, paddingHorizontal: 18, paddingBottom: 12, gap: 12, flexDirection: "row", alignItems: "center" }}>
              <If when={big() || app().icon} else={<View style={{ width: 48, height: 48, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: page().selected }}><Symbol name="terminal" size={22} color={page().text} /></View>}>{(src) => <Image src={src()} style={{ width: 48, height: 48 }} accessibilityLabel="" />}</If>
              <View style={{ flex: 1, gap: 2 }}>
                <Text role="header" style={{ fontSize: 16, lineHeight: 20, fontWeight: 700, numberOfLines: 2, color: page().text }}>{app().name}</Text>
                <Text style={{ ...small(), numberOfLines: 1 }}>{[app().version, app().running ? say("开着", "open now") : ""].filter(Boolean).join(say("，", ", "))}</Text>
              </View>
              <Act bare symbol="xmark" disabled={busyMoving()} title={say("关上", "Close")} onPress={props.close} />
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
    if (isIgnored(row(), quiet())) return [say("你说过不看它的更新", "You chose to ignore its updates")];
    if (u.state === "newer") return isSkipped(row(), quiet()) ? [say(`${u.found} 这一版你说过不提醒`, `You skipped ${u.found}`)] : [say(`可以更新到 ${u.found}`, `Version ${u.found} is available`), say(`从这里查到的：${u.from}`, `Source: ${u.from}`)];
    if (u.state === "unlike") return [say("说不准有没有新版本", "Can’t tell if there’s a newer version"), say(`${u.from}写的是 ${u.found}，装着的是 ${row().version}，不是一种编号`, `${u.from} says ${u.found}, yours says ${row().version}. They aren’t the same kind of number`)];
    if (u.state === "failed") return [say("这次没问成", "No answer this time"), say("没有网，或者对方太忙，过会儿再查一遍", "Offline or too busy. Check again later")];
    if (u.state === "none") return [say("没有地方可查", "Nowhere to check"), say("要到它自己里面看有没有新版本", "Look for updates inside the app itself")];
    return [say("已经是新的", "Up to date"), say(`从这里查到的：${u.from}`, `Source: ${u.from}`)];
  };
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 18, paddingBottom: 20, gap: 16 }}>
        <View style={{ padding: 14, gap: 10, borderRadius: 14, backgroundColor: fade(accent(), hasNewer(row(), quiet()) ? 0.14 : 0.06) }}>
          <If when={row().update} else={
            <><Text style={{ fontSize: 13, color: page().text }}>{busyChecking() ? say("正在查有没有新版本…", "Checking for a newer version…") : say("还没查有没有新版本", "Not checked for updates yet")}</Text><If when={!busyChecking()}><View style={{ alignItems: "flex-start" }}><Act title={say("查一下", "Check now")} onPress={check} /></View></If></>
          }>
            {(update) => (
              <>
                <View style={{ gap: 3 }}>
                  <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, color: page().text }}>{words(update())[0]}</Text>
                  <If when={words(update())[1]}>{(more) => <Text style={small()}>{more()}</Text>}</If>
                </View>
                <If when={update().signer}>
                  <View style={{ gap: 8, flexDirection: "row" }}><View style={{ paddingTop: 2 }}><Symbol name="exclamationmark.triangle.fill" size={12} color={accent()} /></View><Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().text }}>{say("开发者的签名和上次看时不一样。不是你自己换的，先到官网核实再更新", "It’s signed by a different developer than last time. If you didn’t change it yourself, check the official site before updating")}</Text></View>
                </If>
                <If when={update().go?.copy && hasNewer(row(), quiet()) && update().go?.copy}>{(command) => <Text style={{ fontSize: 12, lineHeight: 17, fontFamily: "ui-monospace", userSelect: "text", color: page().sub }}>{command()}</Text>}</If>
                <View style={{ gap: 8, flexDirection: "row", flexWrap: "wrap" }}>
                  <If when={wayTo(update())}>{(way) => <Act strong={hasNewer(row(), quiet())} symbol={way().symbol} title={way().title} onPress={() => perform(way().run)} />}</If>
                  <If when={hasNewer(row(), quiet())}><Act title={say("这一版不提醒", "Skip this version")} onPress={() => skip(row().path, update().found)} /></If>
                  <If when={isIgnored(row(), quiet())} else={<If when={isSkipped(row(), quiet())}><Act title={say("重新提醒", "Stop skipping")} onPress={() => skip(row().path)} /></If>}><Act title={say("重新看它的更新", "Watch its updates")} onPress={() => ignore(row().id!, false)} /></If>
                </View>
              </>
            )}
          </If>
        </View>
        <If when={row().id !== undefined}>
          <View>
            {fact(() => say("占用", "Size"), () => (row().size === undefined ? say("量不到", "Unknown") : sizeText(row().size!)))}
            {fact(() => say("上次用", "Last used"), () => (row().running ? say("现在开着", "Open now") : ago(row().used) || say("没有记录", "Unknown")))}
            {fact(() => say("从哪装的", "From"), () => (row().by === "store" ? "App Store" : row().by === "brew" ? "Homebrew" : say("自己下载的", "Downloaded")))}
            {fact(() => say("在哪", "Where"), () => row().path)}
          </View>
          <View style={{ gap: 8 }}>
            <View style={{ gap: 8, flexDirection: "row", flexWrap: "wrap" }}>
              <Act symbol="trash" title={say("卸载…", "Uninstall…")} onPress={props.clean} />
              <Act symbol="folder" title={say("在访达里显示", "Show in Finder")} onPress={() => perform(() => files.reveal(row().path))} />
            </View>
            <Text style={small()}>{say("先列出会清掉什么，你点头以前什么都不动", "First you see what would go. Nothing is touched until you agree")}</Text>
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
        <Act bare symbol="chevron.left" title={say("回到应用表", "Back to the apps")} onPress={props.back} />
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{say("应用管理的设置", "App manager settings")}</Text>
        <Act title={say("权限和卸载", "Permissions and uninstall")} symbol="arrow.up.forward" onPress={openInAtlas} />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 28, gap: 24 }}>
          <Looks width={118} />
          <SettingGroup title={say("新版本", "Updates")}>
            <SettingRow title={say("打开窗口就查", "Check when the window opens")} note={say("平时你点了才查，查过的留一天。查的时候会把 App Store 应用的编号发给苹果，再问各个应用自己的更新地址；Homebrew 的清单是整份下载，它不知道你装了什么", "Normally it waits for you to ask, and keeps the answer for a day. Checking sends the identifiers of your App Store apps to Apple and asks each app’s own update address. Homebrew’s list is downloaded whole, so it never learns what you have")}>
              <Toggle bare label={say("打开窗口就查", "Check when the window opens")} value={setting("check") === true} onChange={(on) => void saveSetting("check", on)} />
            </SettingRow>
            <View style={{ paddingVertical: 11, gap: 9 }}>
              <Text style={{ fontSize: 13, color: page().text }}>{say("不看这些应用的更新", "Ignore updates for these apps")}</Text>
              <AppsSetting id="ignore" label={say("不看这些应用的更新", "Ignore updates for these apps")} />
            </View>
          </SettingGroup>
          <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
        </View>
      </Scroll>
    </View>
  );
}
