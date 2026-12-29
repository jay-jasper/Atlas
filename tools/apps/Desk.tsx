// 一张应用表：占多大、上次什么时候用、有没有新版本。点一行，右边就是它，能更新、能卸载。
// 卸载先把要删的列出来，点了“移到废纸篓”才动手。
import { accent, Act, BAR, Desk, DeskBar, fade, files, inkOn, Looks, Nothing, openInAtlas, page, perform, program, say, saveSetting, SearchBox, Segments, setting, SettingGroup, SettingRow, Shortcuts, Symbol, toast, Toggle } from "atlas-sdk";
import { cleanup, computed, Image, type InputRef, keymap, List, type ListRef, resource, Scroll, signal, Text, untracked, View } from "nsh";
import { TitleBar } from "nsh/base";
import { Check } from "../shared/Controls";
import { sizeText } from "../shared/units";
import { ago, type By, type Row, rows, type Update } from "./list";
import { apps, busyMoving, canUndo, check, checking, type Item, load, plan, remove, stopChecking, trouble, undo, updates, wayTo } from "./store";

const here = { when: "always", scope: "window" } as const;
const quiet = { when: "notEditing", scope: "window" } as const;
const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;

export function Table(props: { at?: string; path?: string }) {
  const settings = signal(props.at === "settings");
  void load();
  if (props.at === "updates" || (setting("check") === true && !untracked(checking))) void check();
  cleanup(stopChecking);
  return <Desk><If when={settings()} else={<Main newer={props.at === "updates"} clean={props.at === "clean" ? props.path : undefined} />}><Prefs back={() => settings.set(false)} /></If></Desk>;
}

function Main(props: { newer: boolean; clean?: string }) {
  const newer = signal(props.newer);
  const text = signal("");
  const sort = signal<{ by: By; down: boolean }>({ by: "size", down: true });
  const picked = signal<string | null>(props.clean ?? null);
  /** 刚卸完的那个，底下留一条能撤销的话。 */
  const done = signal<string | null>(null);
  const shown = computed(() => rows(apps() ?? [], updates(), { newer: newer(), text: text(), ...sort() }));
  const chosen = () => (picked() ? rows(apps() ?? [], updates(), { newer: false, text: "", by: "name", down: false }).find((row) => row.path === picked()) : undefined);
  const count = () => Object.values(updates()).filter((u) => u.newer).length;
  const biggest = computed(() => Math.max(1, ...(apps() ?? []).map((a) => a.size)));
  /** 窗口窄又开着右边时，省掉长条，名字才放得下。 */
  const tight = signal(false);
  let box: InputRef | undefined;
  let list: ListRef | undefined;
  const step = (by: number) => {
    if (!shown().length) return;
    const at = shown().findIndex((row) => row.path === picked());
    const next = at < 0 ? 0 : Math.min(shown().length - 1, Math.max(0, at + by));
    picked.set(shown()[next]!.path);
    list?.scrollToIndex({ index: next, viewPosition: 0.5, animated: false });
  };
  keymap.bind("mod+f", () => box?.focus(), here);
  keymap.bind("mod+r", () => void check(), here);
  keymap.bind("escape", () => (picked() ? picked.set(null) : text.set("")), here);
  keymap.bind("up", () => step(-1), { ...quiet, repeat: true });
  keymap.bind("down", () => step(1), { ...quiet, repeat: true });
  const busy = () => checking() !== null && !checking()!.done;
  const note = () => {
    if (busy()) return say(`正在查新版本，${Object.keys(updates()).length} / ${checking()!.count}`, `Checking ${Object.keys(updates()).length} of ${checking()!.count}`);
    if (checking()?.problem) return checking()!.problem;
    const all = apps();
    return all ? say(`${all.length} 个，一共 ${sizeText(all.reduce((sum, a) => sum + a.size, 0))}`, `${all.length} apps, ${sizeText(all.reduce((sum, a) => sum + a.size, 0))}`) : "";
  };
  return (
    <View style={{ flex: 1 }}>
      <DeskBar clear title={say("应用管理", "App manager")} note={note()}>
        <If when={canUndo()}><Act bare disabled={busyMoving()} symbol="arrow.uturn.backward" title={say("撤销上次卸载", "Undo the last uninstall")} onPress={() => perform(async () => { done.set(null); await undo(); })} /></If>
        <SearchBox handle={(node) => (box = node)} label={say("找应用", "Find an app")} width={150} value={text()} onChange={text.set} />
        <Segments label={say("看哪些", "Show")} value={newer() ? "newer" : "all"} options={[{ value: "all", title: say("全部", "All") }, { value: "newer", title: count() ? say(`有新版本 ${count()}`, `Updates ${count()}`) : say("有新版本", "Updates") }]} onChange={(to) => newer.set(to === "newer")} />
        <Act symbol="arrow.clockwise" disabled={busy()} title={checking() ? say("再查一遍", "Check again") : say("查新版本", "Check for updates")} onPress={check} />
      </DeskBar>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View onLayout={({ bounds }) => tight.set(bounds.size.width < 700)} style={{ flex: 1 }}>
          <Head tight={tight()} sort={sort()} onSort={(by) => sort.update((now) => ({ by, down: now.by === by ? !now.down : by === "size" }))} />
          <If when={shown().length} else={<Empty newer={newer()} text={text()} busy={busy()} />}>
            <List ref={(node) => (list = node)} each={shown()} keyExtractor={(row) => row.path} estimatedItemSize={48} style={{ flex: 1 }}>
              {(row) => <Line tight={tight()} row={row()} on={picked() === row().path} biggest={biggest()} onPress={() => picked.set(picked() === row().path ? null : row().path)} />}
            </List>
          </If>
        </View>
        <Each of={picked() ? [picked()!] : []} key={(path) => path}>
          {(path) => <Side path={path()} row={chosen()} clean={props.clean === path()} close={() => picked.set(null)} gone={(name) => { picked.set(null); done.set(name); }} />}
        </Each>
      </View>
      <If when={done()}>
        {(name) => (
          <View style={{ position: "absolute", left: 20, right: 20, bottom: 18, alignItems: "center", pointerEvents: "box-none" }}>
            <View role="alert" style={{ maxWidth: 640, paddingLeft: 20, paddingRight: 10, height: 46, gap: 10, borderRadius: 23, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.12)}, 0 10px 32px rgba(0, 0, 0, 0.3)` }}>
              <Text style={{ flexShrink: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{say(`“${name()}”卸载好了，都在废纸篓里`, `“${name()}” is uninstalled. It’s all in the Trash`)}</Text>
              <Act strong title={say("撤销", "Undo")} onPress={() => perform(async () => { done.set(null); await undo(); })} />
              <Act bare symbol="xmark" title={say("知道了", "Dismiss")} onPress={() => done.set(null)} />
            </View>
          </View>
        )}
      </If>
    </View>
  );
}

const WIDE = { version: 176, size: 150, used: 84 };
const sizeWide = (tight: boolean) => (tight ? 72 : WIDE.size);
/** 点哪一列的名字就按哪一列排，再点反过来。 */
function Head(props: { tight: boolean; sort: { by: By; down: boolean }; onSort: (by: By) => void }) {
  const cell = (by: By, title: () => string, width?: () => number) => (
    <View role="button" accessibilityLabel={say(`按${title()}排`, `Sort by ${title()}`)} accessibilityState={{ pressed: props.sort.by === by }} onPress={() => props.onSort(by)} hoverStyle={{ opacity: 0.7 }} style={{ width: width?.(), flex: width ? undefined : 1, height: 26, gap: 4, flexDirection: "row", alignItems: "center" }}>
      <Text style={{ fontSize: 12, fontWeight: props.sort.by === by ? 600 : 400, color: props.sort.by === by ? page().text : page().sub }}>{title()}</Text>
      <If when={props.sort.by === by}><Symbol name={props.sort.down ? "chevron.down" : "chevron.up"} size={8} color={page().text} /></If>
    </View>
  );
  return (
    <View style={{ paddingLeft: 22, paddingRight: 22, gap: 12, flexDirection: "row", borderBottomWidth: 1, borderColor: page().shore }}>
      {cell("name", () => say("应用", "App"))}
      <Text style={{ width: WIDE.version, height: 26, lineHeight: 26, fontSize: 12, color: page().sub }}>{say("版本", "Version")}</Text>
      {cell("size", () => say("占用", "Size"), () => sizeWide(props.tight))}
      {cell("used", () => say("上次用", "Last used"), () => WIDE.used)}
    </View>
  );
}

function Line(props: { tight: boolean; row: Row; on: boolean; biggest: number; onPress: () => void }) {
  const row = () => props.row;
  return (
    <View role="button" accessibilityLabel={row().name} accessibilityState={{ pressed: props.on }} onPress={props.onPress} hoverStyle={{ backgroundColor: fade(page().text, 0.05) }} style={{ height: 48, marginHorizontal: 10, paddingHorizontal: 12, gap: 12, borderRadius: 10, flexDirection: "row", alignItems: "center", backgroundColor: props.on ? fade(accent(), 0.16) : "transparent" }}>
      <View style={{ flex: 1, gap: 11, flexDirection: "row", alignItems: "center" }}>
        <If when={row().icon} else={<View style={{ width: 28, alignItems: "center" }}><Symbol name="terminal" size={18} /></View>}>{(src) => <Image src={src()} style={{ width: 28, height: 28 }} accessibilityLabel="" />}</If>
        <View style={{ flexShrink: 1 }}>
          <Text style={{ fontSize: 13, fontWeight: 500, numberOfLines: 1, color: page().text }}>{row().name}</Text>
          <If when={row().running || row().size === undefined}><Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{row().running ? say("开着", "Open now") : say("命令行程序", "Command-line")}</Text></If>
        </View>
      </View>
      <View style={{ width: WIDE.version, gap: 7, flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flexShrink: 1, fontSize: 12, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{row().version}</Text>
        <If when={row().update?.newer}>
          <View style={{ flexShrink: 0, maxWidth: 112, height: 20, paddingHorizontal: 8, gap: 4, borderRadius: 10, flexDirection: "row", alignItems: "center", backgroundColor: accent() }}>
            <Symbol name="arrow.up" size={8} color={inkOn(accent())} />
            <Text accessibilityLabel={say(`有新版本 ${row().update!.found}`, `Version ${row().update!.found} is available`)} style={{ flexShrink: 1, fontSize: 11, fontWeight: 600, numberOfLines: 1, fontVariant: ["tabular-nums"], color: inkOn(accent()) }}>{row().update!.found ?? ""}</Text>
          </View>
        </If>
      </View>
      <View style={{ width: sizeWide(props.tight), gap: 9, flexDirection: "row", alignItems: "center" }}>
        <If when={row().size !== undefined}>
          <If when={!props.tight}><View style={{ width: 64, height: 5, borderRadius: 3, overflow: "hidden", backgroundColor: fade(page().text, 0.09) }}><View style={{ height: 5, width: `${Math.max(2, (100 * row().size!) / props.biggest)}%`, borderRadius: 3, backgroundColor: accent() }} /></View></If>
          <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().text }}>{sizeText(row().size!)}</Text>
        </If>
      </View>
      <Text style={{ width: WIDE.used, fontSize: 12, numberOfLines: 1, color: page().sub }}>{row().size === undefined ? "" : ago(row().used) || say("没有记录", "Unknown")}</Text>
    </View>
  );
}

function Empty(props: { newer: boolean; text: string; busy: boolean }) {
  const ready = () => apps() !== null || trouble() !== "";
  const unknown = () => Object.values(updates()).filter((u) => !u.found).length;
  return (
    <If when={ready()} else={<Nothing symbol="square.grid.2x2" title={say("正在量每个应用有多大…", "Measuring each app…")} note={say("应用多的话要几秒", "This takes a few seconds if you have a lot")} />}>
      <If when={!trouble() || apps()} else={<Nothing symbol="exclamationmark.triangle" title={say("读不到装了哪些应用", "Couldn’t read your apps")} note={trouble()}><Act title={say("再试一次", "Try again")} onPress={load} /></Nothing>}>
        <If when={!props.text} else={<Nothing symbol="magnifyingglass" title={say(`没有“${props.text}”`, `No results for “${props.text}”`)} note={say("系统自带的应用不在这里", "Apps that came with macOS aren’t listed")} />}>
          <If when={props.newer} else={<Nothing symbol="square.grid.2x2" title={say("没有自己装的应用", "No installed apps")} note={say("系统自带的应用不在这里", "Apps that came with macOS aren’t listed")} />}>
            <If when={checking()} else={
              <Nothing symbol="arrow.down.app" title={say("还没查过新版本", "Not checked yet")} note={say("会问 App Store、应用自己的更新地址、Homebrew 和 GitHub。只查，不替你装", "Asks the App Store, each app’s own update address, Homebrew and GitHub. It only checks, never installs")}>
                <Act strong title={say("查新版本", "Check for updates")} onPress={check} />
              </Nothing>
            }>
              <If when={!props.busy} else={<Nothing symbol="arrow.down.app" title={say("正在一个个问…", "Asking around…")} note={say("查到有新版本的，马上出现在这里", "Apps with a newer version show up here as they’re found")} />}>
                <If when={!checking()?.problem} else={<Nothing symbol="wifi.exclamationmark" title={say("没查成", "The check didn’t finish")} note={checking()?.problem}><Act title={say("再查一遍", "Check again")} onPress={check} /></Nothing>}>
                  <Nothing symbol="checkmark.seal" title={say("没有发现更新的版本", "Nothing newer was found")} note={unknown() ? say(`${unknown()} 个查不到消息，要到它们自己里面看`, `${unknown()} apps have no source to check. Look inside the app itself`) : undefined} />
                </If>
              </If>
            </If>
          </If>
        </If>
      </If>
    </If>
  );
}

/** 右边：选中的这一个。先是它的情况，点了卸载换成要删的清单。 */
function Side(props: { path: string; row?: Row; clean: boolean; close: () => void; gone: (name: string) => void }) {
  const cleaning = signal(props.clean);
  // 卸载时表里可能先没了它，名字和图标还留着
  let last = untracked(() => props.row);
  const row = () => (last = props.row ?? last);
  const big = resource(() => (props.path.startsWith("brew:") ? Promise.resolve("") : program.json<string>("appclean", ["icon", props.path])));
  return (
    <View style={{ width: 316, backgroundColor: page().water, borderLeftWidth: 1, borderColor: page().shore }}>
      <If when={row()} else={<Nothing symbol="app.dashed" title={apps() ? say("找不到这个应用了", "That app is gone") : say("正在读…", "Reading…")}><If when={apps()}><Act title={say("关上", "Close")} onPress={props.close} /></If></Nothing>}>
        {(app) => (
          <View style={{ flex: 1 }}>
            <View style={{ paddingTop: 18, paddingHorizontal: 18, paddingBottom: 14, gap: 12, flexDirection: "row", alignItems: "center" }}>
              <If when={big() || app().icon} else={<View style={{ width: 52, height: 52, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: page().selected }}><Symbol name="terminal" size={24} color={page().text} /></View>}>{(src) => <Image src={src()} style={{ width: 52, height: 52 }} accessibilityLabel="" />}</If>
              <View style={{ flex: 1, gap: 2 }}>
                <Text role="header" style={{ fontSize: 16, lineHeight: 20, fontWeight: 700, numberOfLines: 2, color: page().text }}>{app().name}</Text>
                <Text style={small()}>{app().version}</Text>
              </View>
              <Act bare symbol="xmark" title={say("关上", "Close")} onPress={props.close} />
            </View>
            <If when={cleaning()} else={<About row={app()} clean={() => cleaning.set(true)} />}><Plan row={app()} back={() => cleaning.set(false)} gone={() => props.gone(app().name)} /></If>
          </View>
        )}
      </If>
    </View>
  );
}

function About(props: { row: Row; clean: () => void }) {
  const row = () => props.row;
  const installed = () => row().size !== undefined;
  const fact = (name: () => string, value: () => string) => <View style={{ minHeight: 28, gap: 12, flexDirection: "row", alignItems: "center" }}><Text style={{ width: 58, ...small() }}>{name()}</Text><Text style={{ flex: 1, fontSize: 13, numberOfLines: 2, userSelect: "text", color: page().text }}>{value()}</Text></View>;
  const words = (u: Update) => (u.newer ? say(`可以更新到 ${u.found}`, `Version ${u.found} is available`) : u.found ? say("已经是新的", "Up to date") : say("查不到新版本的消息", "No source to check"));
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 18, paddingBottom: 20, gap: 16 }}>
        <View style={{ padding: 14, gap: 10, borderRadius: 14, backgroundColor: fade(accent(), row().update?.newer ? 0.14 : 0.06) }}>
          <If when={row().update} else={
            <><Text style={{ fontSize: 13, color: page().text }}>{checking() && !checking()!.done ? say("正在查有没有新版本…", "Checking for a newer version…") : checking() ? say("查不到新版本的消息", "No source to check") : say("还没查有没有新版本", "Not checked for updates yet")}</Text><If when={!checking()}><View style={{ alignItems: "flex-start" }}><Act title={say("查一下", "Check now")} onPress={check} /></View></If></>
          }>
            {(update) => (
              <>
                <View style={{ gap: 2 }}>
                  <Text style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{words(update())}</Text>
                  <If when={update().from}>{(from) => <Text style={small()}>{say(`从这里查到的：${from()}`, `Source: ${from()}`)}</Text>}</If>
                </View>
                <If when={wayTo(update())}>{(way) => <View style={{ alignItems: "flex-start" }}><Act strong={update().newer} symbol={way().symbol} title={way().title} onPress={() => perform(way().run)} /></View>}</If>
                <If when={update().go?.copy}>{(command) => <Text style={{ fontSize: 12, lineHeight: 17, fontFamily: "ui-monospace", userSelect: "text", color: page().sub }}>{command()}</Text>}</If>
              </>
            )}
          </If>
        </View>
        <If when={installed()}>
          <View>
            {fact(() => say("占用", "Size"), () => sizeText(row().size ?? 0))}
            {fact(() => say("上次用", "Last used"), () => (row().running ? say("现在开着", "Open now") : ago(row().used) || say("没有记录", "Unknown")))}
            {fact(() => say("在哪", "Where"), () => row().path)}
          </View>
          <View style={{ gap: 8, alignItems: "flex-start" }}>
            <Act symbol="folder" title={say("在访达里显示", "Show in Finder")} onPress={() => perform(() => files.reveal(row().path))} />
            <Act symbol="trash" title={say("卸载…", "Uninstall…")} onPress={props.clean} />
            <Text style={small()}>{say("先列出会删什么，你点头以前什么都不动", "First you see what would go. Nothing is touched until you agree")}</Text>
          </View>
        </If>
      </View>
    </Scroll>
  );
}

/** 要卸掉的清单。只有最下面那个按钮会动手。 */
function Plan(props: { row: Row; back: () => void; gone: () => void }) {
  const items = signal<Item[] | null>(null);
  const picked = signal<Record<string, boolean>>({});
  const problem = signal("");
  const { path } = untracked(() => props.row);
  plan(path).then((all) => { picked.set(Object.fromEntries(all.map((i) => [i.path, i.sure]))); items.set(all); }, (error: Error) => problem.set(error.message));
  const chosen = () => (items() ?? []).filter((i) => picked()[i.path]);
  const total = () => chosen().reduce((sum, i) => sum + i.size, 0);
  const whole = () => picked()[path] === true;
  const go = async () => {
    const some = chosen();
    const app = whole();
    const { name } = props.row;
    const done = await remove(some.map((i) => i.path));
    if (app && done.gone && !done.failed.length) return props.gone();
    if (app && !done.gone) toast(say(`“${name}”没有卸掉`, `“${name}” wasn’t removed`), true);
    else if (done.failed.length) toast(app ? say(`应用卸了，还有 ${done.failed.length} 项系统不让动`, `The app is gone, but macOS protected ${done.failed.length} items`) : say(`${done.failed.length} 项系统不让动`, `macOS protected ${done.failed.length} items`), true);
    else toast(say(`清掉了 ${done.moved.length} 项，应用还在`, `Removed ${done.moved.length} items. The app is still here`));
    items.update((all) => all && all.filter((i) => !done.moved.includes(i.path)));
  };
  const words = () => {
    if (!chosen().length) return say("一项都没勾", "Nothing is ticked");
    const what = say(`${chosen().length} 项，一共 ${sizeText(total())}，移到废纸篓，能撤销。`, `${chosen().length} items, ${sizeText(total())}, go to the Trash. You can undo it.`);
    return what + (whole() && props.row.running ? say("它开着，会先退出", " It’s open and will quit first") : chosen().some((i) => i.admin) ? say("有的要管理员密码", " Some need an admin password") : "");
  };
  return (
    <View style={{ flex: 1 }}>
      <If when={items()} else={<Text style={{ flex: 1, paddingHorizontal: 18, ...small() }}>{problem() || say("正在找它留下的东西…", "Looking for what it left behind…")}</Text>}>
        <Text style={{ paddingHorizontal: 18, paddingBottom: 8, ...small() }}>{say("跟它有关的都在这里，勾着的会移走", "Everything that belongs to it. Ticked items will go")}</Text>
        <Scroll style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 18, paddingBottom: 12 }}>
            <Each of={items() ?? []} key={(i) => i.path}>
              {(item) => (
                <View style={{ paddingVertical: 7, gap: 10, flexDirection: "row", alignItems: "flex-start" }}>
                  <View style={{ paddingTop: 1 }}><Check on={picked()[item().path] ?? false} disabled={busyMoving()} label={item().path} onChange={(on) => picked.set({ ...picked(), [item().path]: on })} /></View>
                  <View style={{ flex: 1, gap: 1 }}>
                    <View style={{ gap: 8, flexDirection: "row" }}>
                      <Text style={{ flex: 1, fontSize: 13, lineHeight: 17, numberOfLines: 1, color: page().text }}>{[item().why, item().admin ? say("要管理员密码", "needs an admin password") : ""].filter(Boolean).join(say("，", ", "))}</Text>
                      <Text style={{ fontSize: 12, lineHeight: 17, fontVariant: ["tabular-nums"], color: page().sub }}>{sizeText(item().size)}</Text>
                    </View>
                    <Text style={{ fontSize: 11, lineHeight: 15, numberOfLines: 2, color: page().sub }}>{item().path.replace(/^\/Users\/[^/]+/, "~")}</Text>
                  </View>
                </View>
              )}
            </Each>
          </View>
        </Scroll>
      </If>
      <View style={{ padding: 16, gap: 11, borderTopWidth: 1, borderColor: page().shore }}>
        <If when={items()}><Text style={{ fontSize: 12, lineHeight: 17, color: page().text }}>{busyMoving() ? say("正在移走…要密码的话，系统会问你", "Moving… macOS may ask for a password") : words()}</Text></If>
        <View style={{ gap: 8, flexDirection: "row" }}>
          <Act title={say("先不卸", "Not now")} disabled={busyMoving()} onPress={props.back} />
          <If when={items()}><Act strong symbol="trash" title={say("移到废纸篓", "Move to Trash")} disabled={busyMoving() || !chosen().length} onPress={() => perform(go)} /></If>
        </View>
      </View>
    </View>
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
            <SettingRow title={say("打开窗口就查", "Check when the window opens")} note={say("平时你点了才查。查的时候会把应用的编号发给 App Store，再问各个应用自己的更新地址；Homebrew 的清单是整份下载，它不知道你装了什么", "Normally it waits for you to ask. Checking sends app identifiers to the App Store and asks each app’s own update address. Homebrew’s list is downloaded whole, so it never learns what you have")}>
              <Toggle bare label={say("打开窗口就查", "Check when the window opens")} value={setting("check") === true} onChange={(on) => void saveSetting("check", on)} />
            </SettingRow>
          </SettingGroup>
          <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
        </View>
      </Scroll>
    </View>
  );
}
