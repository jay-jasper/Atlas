// 主窗口：照片墙，图是主角，按天分段，每行一样高、铺满整行。没有侧栏，顶上一条搜索和筛选。双击或空格看大图。设置是它的一页。
import { accent, Act, BAR, Desk, DeskBar, fade, files, Nothing, page, perform, say, SearchBox, setting, Symbol, toast, Tune } from "atlas-sdk";
import { computed, Image, type InputRef, keymap, List, type ListRef, type PressEvent, resource, signal, Text, View } from "nsh";
import { AlertDialog, Slider, TitleBar } from "nsh/base";
import { currentWindow, Menu } from "nsh/desktop";
import { type Goal, hand, open as openGoals } from "../shared/hand";
import { saved } from "../shared/saved";
import { sizeText } from "../shared/units";
import { combine, edit, pin, readText, redact, shoot } from "./flow";
import { Setup } from "./Setup";
import { ask, load, picture, putBack, shots, stars, texts, toggleStar, trash, trashed, unread } from "./shots";
import { appOf, beside, isLong, layOut, matching, MOST, nameOf, type Shot, sourceOf, type Tile } from "./wall";

const GAP = 8;
const EDGE = 18;
const WEEK = 7 * 86_400_000;
const height = saved("height", 190);

/** 顶上直接摆出来的几样；`from:` 加来源、`app:` 加应用、`recent` 在“来源”里。 */
const KINDS = {
  all: { title: () => say("全部", "All"), has: () => true },
  starred: { title: () => say("收藏", "Starred"), has: (s: Shot) => stars().includes(s.path) },
  long: { title: () => say("长图", "Long"), has: isLong },
  video: { title: () => say("录像", "Videos"), has: (s: Shot) => s.video },
} as const;
type Kind = keyof typeof KINDS;
const kinds = Object.keys(KINDS) as Kind[];

const when = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const shapeOf = (s: Shot) => (s.width ? `${s.width} × ${s.height}` : "");
const shadow = "0 8px 28px rgba(0, 0, 0, 0.24)";

interface Deed {
  id: string;
  title: string;
  symbol: string;
  key?: string;
  run: () => unknown;
}

/** 主窗口里也能截，和命令是一回事。 */
const WAYS: (readonly [title: () => string, run: () => unknown])[] = [
  [() => say("截图", "Capture an area"), () => shoot("area")],
  [() => say("截取窗口", "Capture a window"), () => shoot("window")],
  [() => say("截取整个屏幕", "Capture the whole screen"), () => shoot("screen")],
  [() => say("延时截图", "Capture after a delay"), () => shoot("timer")],
  [() => say("滚动截图", "Scrolling capture"), () => shoot("area", { goal: "w" })],
  [() => say("识别屏幕上的文字", "Read text on screen"), () => shoot("area", { goal: "t" })],
  [() => say("为屏幕区域打码", "Redact part of the screen"), () => shoot("area", { goal: "x" })],
];
const SETTINGS = "settings";
/** 比这窄就不放调大小的滑块，按 ⌘+、⌘- 也能调。 */
const ROOMY = 960;
const size = (by: number) => void height.set(Math.min(340, Math.max(110, height() + by)));

export function Gallery(props: { settings?: boolean }) {
  const place = signal<string>(props.settings ? SETTINGS : "all");
  const text = signal("");
  const width = signal(800);
  const picked = signal<string[]>([]);
  /** 正在看大图的那张。 */
  const viewing = signal<string | null>(null);
  const failed = signal("");
  const goals = resource(() => openGoals().catch((): Goal[] => []));
  let box: InputRef | undefined;
  let list: ListRef | undefined;

  const refresh = () => load().then(() => failed.set(""), (error: Error) => failed.set(error.message));
  void refresh();
  // 去截了一张、标注完回来，马上能看到
  currentWindow().on("focusChange", ({ focused }) => focused && void refresh());

  const all = () => shots() ?? [];
  const counted = (of: (s: Shot) => string) => {
    const counts = new Map<string, number>();
    for (const s of all()) if (of(s)) counts.set(of(s), (counts.get(of(s)) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]);
  };
  const has = (at: string) => (at in KINDS ? KINDS[at as Kind].has : at === "recent" ? (s: Shot) => s.at > Date.now() - WEEK : at.startsWith("from:") ? (s: Shot) => sourceOf(s) === at.slice(5) : (s: Shot) => appOf(s) === at.slice(4));
  const found = computed(() => (place() === SETTINGS ? [] : matching(all().filter(has(place())), text() ? texts() : {}, text())));
  const lines = computed(() => layOut(found(), Math.max(200, width() - EDGE * 2), height(), GAP));
  const chosen = computed(() => {
    const on = new Set(picked());
    return on.size ? found().filter((s) => on.has(s.path)) : [];
  });
  const open = computed(() => found().find((s) => s.path === viewing()));
  const targets = () => (open() ? [open()!] : chosen());
  /** 从“来源”里挑了一样，按钮就写它的名字。 */
  const narrowed = () => (place() in KINDS || place() === SETTINGS ? "" : place() === "recent" ? say("最近 7 天", "Last 7 days") : place().slice(place().indexOf(":") + 1) || say("其他来源", "Other sources"));
  const narrow = () => {
    const entry = (label: string, to: string) => ({ type: "checkbox" as const, label, checked: place() === to, onSelect: () => go(place() === to ? "all" : to) });
    const [apps, made] = [counted(appOf).slice(0, 20), counted(sourceOf)];
    const others = all().filter((s) => !sourceOf(s)).length;
    void Menu.popup([
      entry(say("最近 7 天", "Last 7 days"), "recent"),
      { type: "separator" as const },
      ...made.map(([name, n]) => entry(`${name}  ${n}`, `from:${name}`)),
      ...(others ? [entry(say(`其他来源  ${others}`, `Other sources  ${others}`), "from:")] : []),
      ...(apps.length ? [{ type: "separator" as const }, ...apps.map(([name, n]) => entry(`${name}  ${n}`, `app:${name}`))] : []),
    ]);
  };

  const go = (to: string) => {
    place.set(to);
    picked.set([]);
    viewing.set(null);
    list?.scrollToOffset({ offset: 0, animated: false });
  };
  const show = (path: string) => {
    const at = lines().findIndex((line) => "tiles" in line && line.tiles.some((t) => t.shot.path === path));
    if (at >= 0) list?.scrollToIndex({ index: at, viewPosition: 0.5 });
  };
  /** 左右键：大图里翻页，墙上挪选中的那张。 */
  const step = (by: number) => {
    const from = found().findIndex((s) => s.path === (viewing() ?? picked().at(-1)));
    if (from < 0) return;
    const next = found()[from + by];
    if (!next) return;
    if (viewing()) viewing.set(next.path);
    picked.set([next.path]);
    show(next.path);
  };
  const climb = (by: 1 | -1) => {
    const from = picked().at(-1);
    if (viewing() || !from) return;
    const next = beside(lines(), from, by, GAP);
    picked.set([next]);
    show(next);
  };
  const press = (s: Shot, event: PressEvent) => {
    if (event.modifiers.platform) return picked.update((now) => (now.includes(s.path) ? now.filter((p) => p !== s.path) : [...now, s.path]));
    if (event.modifiers.shift && picked().length) {
      const [a, b] = [found().findIndex((one) => one.path === picked()[0]), found().indexOf(s)];
      // 从哪张开始选的留在第一个，再按 Shift 还从它算
      const range = found().slice(Math.min(a, b), Math.max(a, b) + 1).map((one) => one.path);
      return picked.set(a > b ? range.reverse() : range);
    }
    picked.set([s.path]);
    if (event.clickCount === 2) viewing.set(s.path);
  };

  const save = async (all: Shot[]) => {
    const [folder] = await files.pick({ folders: true, files: false });
    if (!folder) return;
    await ask("export", folder, ...all.map((s) => s.path));
    toast(say(`已保存到“${nameOf(folder)}”`, `Saved to “${nameOf(folder)}”`));
  };
  const drop = async (all: Shot[]) => {
    const { action } = await AlertDialog.show({
      title: all.length === 1 ? say("将这张图片移到废纸篓？", "Move this item to the Trash?") : say(`将这 ${all.length} 张图片移到废纸篓？`, `Move ${all.length} items to the Trash?`),
      description: all.length === 1 ? say("之后可以放回原处", "You can put it back afterwards") : say("之后可以放回原处", "You can put them back afterwards"),
      closeOnEscape: true,
      actions: [{ id: "keep", label: say("取消", "Cancel"), role: "cancel" }, { id: "trash", label: say("移到废纸篓", "Move to Trash"), role: "destructive" }],
    });
    if (action !== "trash") return;
    // 大图里删了，接着看下一张
    const at = found().findIndex((s) => s.path === all[0]!.path);
    const next = viewing() ? (found()[at + 1] ?? found()[at - 1])?.path : undefined;
    const left = await trash(all.map((s) => s.path));
    viewing.set(next ?? null);
    picked.set(next ? [next] : []);
    if (left) toast(say(`${left} 张图片未能移到废纸篓`, `Couldn’t move ${left} ${left === 1 ? "item" : "items"} to the Trash`), true);
  };
  /** 能对这几张做的事。前几件直接放在外面，其余在菜单里。 */
  const deeds = (all: Shot[]): Deed[] => {
    const one = all.length === 1 && !all[0]!.video;
    const path = all[0]!.path;
    const own = (id: string, title: string, symbol: string, run: () => unknown) => (one ? [{ id, title, symbol, run }] : []);
    const other = (id: Goal, title: string, symbol: string) => (goals()?.includes(id) ? [{ id, title, symbol, run: () => hand(id, all.map((s) => s.path)) }] : []);
    return [
      { id: "copy", title: say("复制", "Copy"), symbol: "doc.on.doc", key: "mod+c", run: async () => { await ask(setting("plain") === true ? "copy-plain" : "copy", ...all.map((s) => s.path)); toast(say("已复制", "Copied")); } },
      ...own("edit", say("编辑", "Edit"), "pencil.tip.crop.circle", () => edit(path)),
      // 先点的排前面
      ...(all.length > 1 && all.length <= MOST && all.every((s) => !s.video) ? [{ id: "combine", title: say("拼成一张", "Combine"), symbol: "rectangle.split.2x1", run: () => combine(picked().filter((p) => all.some((s) => s.path === p))) }] : []),
      { id: "save", title: say("保存到…", "Save to…"), symbol: "folder", key: "mod+s", run: () => save(all) },
      { id: "star", title: all.every((s) => stars().includes(s.path)) ? say("取消收藏", "Unstar") : say("收藏（不会自动清理）", "Star (never cleaned up)"), symbol: all.every((s) => stars().includes(s.path)) ? "star.fill" : "star", key: "mod+d", run: () => toggleStar(all.map((s) => s.path)) },
      ...own("pin", say("贴在屏幕上", "Pin to screen"), "pin", () => pin(path)),
      ...own("text", say("识别文字", "Read text"), "text.viewfinder", () => readText([path])),
      ...own("redact", say("自动打码", "Redact"), "eye.slash", () => redact(path)),
      ...(one ? other("l", say("翻译", "Translate"), "character.bubble") : []),
      ...other("q", say("询问 AI", "Ask AI"), "bubble.left.and.text.bubble.right"),
      ...other("u", say("上传", "Upload"), "icloud.and.arrow.up"),
      ...(all.length === 1 ? [{ id: "open", title: say("用默认应用打开", "Open in default app"), symbol: "arrow.up.forward.app", key: "mod+o", run: () => ask("open", all[0]!.path) }] : []),
      { id: "reveal", title: say("在访达中显示", "Show in Finder"), symbol: "magnifyingglass", key: "mod+shift+f", run: () => ask("reveal", ...all.map((s) => s.path)) },
      { id: "path", title: say("复制文件路径", "Copy file path"), symbol: "link", run: async () => { await ask("copy-path", ...all.map((s) => s.path)); toast(say("已复制", "Copied")); } },
      { id: "trash", title: say("移到废纸篓", "Move to Trash"), symbol: "trash", key: "mod+backspace", run: () => drop(all) },
    ];
  };
  const menu = (all: Shot[], at?: { x: number; y: number }) =>
    void Menu.popup(deeds(all).flatMap((d) => [...(d.id === "trash" ? [{ type: "separator" as const }] : []), { label: d.title, onSelect: () => void perform(d.run) }]), at);
  /** `strong` 是看大图时：墙上最亮的只有“截图”。 */
  const Deeds = (props: { strong?: boolean }) => {
    const outside = ["copy", "edit", "combine", "save"];
    const now = () => deeds(targets());
    const find = (id: string) => now().find((d) => d.id === id)!;
    return (
      <If when={targets().length}>
        <Each of={now().filter((d) => outside.includes(d.id))} key={(d) => d.id}>
          {(d) => <Act title={d().title} symbol={d().symbol} strong={props.strong && d().id === "copy"} onPress={() => perform(() => find(d().id).run())} />}
        </Each>
        <Act bare title={find("star").title} symbol={find("star").symbol} onPress={() => perform(() => find("star").run())} />
        <Act bare title={say("移到废纸篓", "Move to Trash")} symbol="trash" onPress={() => perform(() => find("trash").run())} />
        <Act bare title={say("更多", "More")} symbol="ellipsis" onPress={() => menu(targets())} />
      </If>
    );
  };

  const here = { scope: "window" } as const;
  const quiet = { scope: "window", when: "notEditing" } as const;
  for (const [key, id] of [["mod+c", "copy"], ["mod+s", "save"], ["mod+d", "star"], ["mod+o", "open"], ["mod+shift+f", "reveal"], ["mod+backspace", "trash"]] as const) {
    keymap.bind(key, () => {
      const deed = targets().length ? deeds(targets()).find((d) => d.id === id) : undefined;
      if (deed) void perform(deed.run);
    }, here);
  }
  keymap.bind("mod+a", () => viewing() || place() === SETTINGS || picked.set(found().map((s) => s.path)), here);
  for (const [key, by] of [["mod+=", 20], ["mod+-", -20]] as const) keymap.bind(key, () => size(by), here);
  keymap.bind("mod+z", () => trashed().length && void perform(putBack), here);
  keymap.bind("mod+f", () => { if (place() === SETTINGS) go("all"); viewing.set(null); box?.focus(); }, { scope: "window", when: "always" });
  keymap.bind("escape", () => (viewing() ? viewing.set(null) : place() === SETTINGS ? go("all") : picked().length ? picked.set([]) : text.set("")), { scope: "window", when: "always" });
  keymap.bind("space", () => (viewing() ? viewing.set(null) : chosen().length && viewing.set(chosen().at(-1)!.path)), { ...quiet, overFocused: "pointer" });
  for (const [key, by] of [["left", -1], ["right", 1]] as const) keymap.bind(key, () => step(by), { ...quiet, repeat: true });
  for (const [key, by] of [["up", -1], ["down", 1]] as const) keymap.bind(key, () => climb(by), { ...quiet, repeat: true });

  const note = () => {
    if (!shots() || place() === "all" && !text()) return "";
    const count = say(`${found().length} 张`, `${found().length} ${found().length === 1 ? "item" : "items"}`);
    return text() && unread() ? say(`${count}，${unread()} 张正在识别文字`, `${count}, reading text in ${unread()}`) : count;
  };
  return (
    <View style={{ flex: 1 }}>
      <Desk>
        <If when={place() !== SETTINGS} else={<Setup back={() => go("all")} />}>
          <TitleBar style={{ height: BAR, paddingLeft: 98, paddingRight: 16, gap: 10, alignItems: "center" }}>
            <View style={{ flex: 1, minWidth: 120, maxWidth: 250 }}><SearchBox handle={(node) => (box = node)} label={say("搜索图中文字、应用、日期", "Search text, apps, dates")} value={text()} onChange={(v) => { text.set(v); picked.set([]); }} /></View>
            <View role="tablist" style={{ gap: 2, flexDirection: "row" }}>
              <Each of={kinds}>{(kind) => <Chip title={KINDS[kind()].title()} on={place() === kind()} onPress={() => go(kind())} />}</Each>
              <Chip more title={narrowed() || say("来源", "Source")} on={narrowed() !== ""} onPress={narrow} />
            </View>
            <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{note()}</Text>
            <If when={width() >= ROOMY}><Zoom /></If>
            <Tune />
            <View style={{ gap: 2, flexDirection: "row" }}>
              <Act strong title={say("截图", "Capture")} symbol="camera.viewfinder" onPress={() => perform(() => shoot("area"))} />
              <Act bare title={say("其他截图方式", "Other ways to capture")} symbol="chevron.down" onPress={() => void Menu.popup(WAYS.map(([name, run]) => ({ label: name(), onSelect: () => void perform(run) })))} />
            </View>
          </TitleBar>
          <View style={{ flex: 1 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
            <If when={lines().length} else={
              <If when={shots() || failed()}>
                <If when={failed()} else={
                  <Nothing
                    symbol={text() ? "text.magnifyingglass" : "photo.on.rectangle.angled"}
                    title={text() ? say("没有图片包含这些文字", "No images contain that text") : all().length ? say("这里还没有图片", "No images here yet") : say("还没有截图", "No captures yet")}
                    note={text() ? (unread() ? say(`${unread()} 张图片仍在识别文字，请稍后再试`, `Still reading text in ${unread()} ${unread() === 1 ? "image" : "images"}. Check back soon`) : undefined) : all().length ? undefined : say("截图会显示在这里，放入“图片/Atlas”文件夹的图片也会显示", "Your captures appear here, along with any images you put in Pictures/Atlas")}
                  >
                    <If when={!text() && !all().length}><Act strong title={say("截取区域", "Capture an area")} symbol="camera.viewfinder" onPress={() => perform(() => shoot("area"))} /></If>
                  </Nothing>
                }>
                  {(why) => <Nothing symbol="exclamationmark.triangle" title={say("无法读取截图文件夹", "Couldn’t read the captures folder")} note={why()}><Act title={say("重试", "Try again")} onPress={refresh} /></Nothing>}
                </If>
              </If>
            }>
              <List ref={(node) => (list = node)} each={lines()} keyExtractor={(line) => line.id} estimatedItemSize={height()} role="listbox" contentStyle={{ paddingBottom: 72 }} style={{ flex: 1 }}>
                {(line) => {
                  // 格子会换给别的行用，所以每次都从 line() 里读
                  const head = () => { const now = line(); return "day" in now ? now : null; };
                  const row = () => { const now = line(); return "tiles" in now ? now : null; };
                  return (
                    <If when={head()} else={
                      <View style={{ height: (row()?.height ?? 0) + GAP, paddingHorizontal: EDGE, gap: GAP, flexDirection: "row" }}>
                        <Each of={row()?.tiles ?? []} key={(tile) => tile.shot.path}>
                          {(tile) => (
                            <Photo
                              tile={tile()} height={row()?.height ?? 0} on={picked().includes(tile().shot.path)} starred={stars().includes(tile().shot.path)}
                              deeds={() => deeds([tile().shot])}
                              press={(event) => press(tile().shot, event)}
                              menu={(at) => {
                                if (!picked().includes(tile().shot.path)) picked.set([tile().shot.path]);
                                menu(chosen(), at);
                              }}
                            />
                          )}
                        </Each>
                      </View>
                    }>
                      {(day) => (
                        <View style={{ height: 40, paddingHorizontal: EDGE + 2, paddingBottom: 8, gap: 8, flexDirection: "row", alignItems: "flex-end" }}>
                          <Text role="header" style={{ fontSize: 15, fontWeight: 600, color: page().text }}>{day().day}</Text>
                          <Text style={{ fontSize: 12, lineHeight: 18, fontVariant: ["tabular-nums"], color: page().sub }}>{String(day().count)}</Text>
                        </View>
                      )}
                    </If>
                  );
                }}
              </List>
            </If>
            <If when={chosen().length || trashed().length}>
              <View style={{ position: "absolute", left: 0, right: 0, bottom: 18, alignItems: "center" }}>
                <View style={{ paddingLeft: 18, paddingRight: 8, height: 44, gap: 8, borderRadius: 22, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: shadow }}>
                  <If when={chosen().length} else={
                    <>
                      <Text style={{ fontSize: 13, color: page().text }}>{say("已移到废纸篓", "Moved to the Trash")}</Text>
                      <Act strong title={say("放回原处", "Put back")} symbol="arrow.uturn.backward" onPress={() => perform(putBack)} />
                      <Act bare title={say("知道了", "Dismiss")} symbol="xmark" onPress={() => trashed.set([])} />
                    </>
                  }>
                    <Text style={{ marginRight: 6, fontSize: 13, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{chosen().length === 1 ? shapeOf(chosen()[0]!) || when(chosen()[0]!.at) : say(`已选择 ${chosen().length} 张`, `${chosen().length} selected`)}</Text>
                    <Deeds />
                  </If>
                </View>
              </View>
            </If>
          </View>
        </If>
      </Desk>
      <If when={open()}>
        {(shot) => (
          <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: page().panel }}>
            <TitleBar style={{ height: BAR, paddingLeft: 88, paddingRight: 16, gap: 8, alignItems: "center" }}>
              <Act bare title={say("返回截图墙", "Back to the capture wall")} symbol="chevron.left" onPress={() => viewing.set(null)} />
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{nameOf(shot().path)}</Text>
                <Text style={{ fontSize: 11, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{say(`第 ${found().indexOf(shot()) + 1} 张，共 ${found().length} 张   ${[shapeOf(shot()), sizeText(shot().size)].filter(Boolean).join("   ")}`, `${found().indexOf(shot()) + 1} of ${found().length}   ${[shapeOf(shot()), sizeText(shot().size)].filter(Boolean).join("   ")}`)}</Text>
              </View>
              <Deeds strong />
            </TitleBar>
            <View style={{ flex: 1, paddingHorizontal: 14, paddingBottom: 20, gap: 14, flexDirection: "row", alignItems: "center" }}>
              <Act bare disabled={found()[0] === shot()} title={say("上一张", "Previous")} symbol="chevron.left" onPress={() => step(-1)} />
              <Each of={[shot()]} key={(s) => s.path}>{(s) => <Large shot={s()} play={() => perform(() => ask("open", s().path))} />}</Each>
              <Act bare disabled={found().at(-1) === shot()} title={say("下一张", "Next")} symbol="chevron.right" onPress={() => step(1)} />
            </View>
          </View>
        )}
      </If>
    </View>
  );
}

/** 顶上筛选的一样。选中的是深色，红的只有“截图”。 */
function Chip(props: { title: string; on: boolean; more?: boolean; onPress: () => void }) {
  const ink = () => (props.on ? page().panel : page().text);
  return (
    <View
      role={props.more ? "button" : "tab"}
      accessibilityLabel={props.title}
      accessibilityState={props.more ? undefined : { selected: props.on }}
      onPress={props.onPress}
      hoverStyle={props.on ? undefined : { backgroundColor: page().selected }}
      style={{ height: 28, maxWidth: 130, paddingHorizontal: 11, gap: 5, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: props.on ? page().text : "transparent" }}
    >
      <Text style={{ flexShrink: 1, fontSize: 13, numberOfLines: 1, fontWeight: props.on ? 600 : 400, color: ink() }}>{props.title}</Text>
      <If when={props.more}><Symbol name="chevron.down" size={8} color={ink()} /></If>
    </View>
  );
}

/** 图多大，记着下次还这样。 */
function Zoom() {
  return (
    <View style={{ gap: 7, flexDirection: "row", alignItems: "center" }}>
      <Symbol name="photo" size={10} />
      <Slider
        accessibilityLabel={say("图片大小", "Image size")}
        min={110} max={340} step={10} value={height()}
        onChange={({ value }) => void height.set(value as number)}
        style={{ width: 92 }}
        trackStyle={{ height: 20, justifyContent: "center" }}
        indicatorStyle={{ height: 4, borderRadius: 2, backgroundColor: page().shore }}
        rangeStyle={{ borderRadius: 2, backgroundColor: page().sub }}
        thumbStyle={{ width: 14, height: 14, borderRadius: 7, backgroundColor: page().land, boxShadow: `0 0 0 1px ${fade(page().text, 0.2)}, 0 1px 3px rgba(0, 0, 0, 0.2)` }}
      />
      <Symbol name="photo" size={15} />
    </View>
  );
}

function Photo(props: { tile: Tile; height: number; on: boolean; starred: boolean; deeds: () => Deed[]; press: (event: PressEvent) => void; menu: (at: { x: number; y: number }) => void }) {
  const shot = () => props.tile.shot;
  const over = signal(false);
  /** 鼠标停上去能直接做的，窄图放不下就少放。选中了的看底下那条。 */
  const quick = () => (over() && !props.on && props.height >= 110 ? props.deeds().filter((d) => ["copy", "edit", "pin"].includes(d.id)).slice(0, Math.floor((props.tile.width - 12) / 36)) : []);
  const src = resource(() => picture(props.tile.shot.path));
  const mark = () => ({ position: "absolute", left: 7, height: 20, paddingHorizontal: 6, borderRadius: 10, flexDirection: "row", alignItems: "center", backgroundColor: page().water }) as const;
  return (
    <View
      role="option"
      accessibilityLabel={`${nameOf(shot().path)}，${when(shot().at)}`}
      accessibilityState={{ selected: props.on }}
      onPress={props.press}
      onContextMenu={({ pagePosition }) => props.menu(pagePosition)}
      onMouseEnter={() => over.set(true)}
      onMouseLeave={() => over.set(false)}
      hoverStyle={{ boxShadow: props.on ? `0 0 0 3px ${accent()}` : "0 6px 18px rgba(0, 0, 0, 0.2)" }}
      style={{ width: props.tile.width, height: props.height, borderRadius: 7, overflow: "hidden", backgroundColor: page().water, boxShadow: props.on ? `0 0 0 3px ${accent()}` : `0 0 0 1px ${fade(page().text, 0.08)}` }}
    >
      <If when={src()} else={
        <If when={src() === ""}><View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Symbol name={shot().video ? "video.slash" : "photo"} size={20} /></View></If>
      }>
        {(data) => <Image src={data()} fadeDuration={120} style={{ width: props.tile.width, height: props.height, objectFit: "cover", objectPosition: "top" }} />}
      </If>
      <If when={shot().video}><View style={{ ...mark(), bottom: 7 }}><Symbol name="play.fill" size={9} color={page().text} /></View></If>
      <If when={props.starred}><View style={{ ...mark(), top: 7 }}><Symbol name="star.fill" size={9} color={page().text} /></View></If>
      <If when={quick().length}>
        <View style={{ position: "absolute", right: 7, bottom: 7, padding: 3, gap: 2, borderRadius: 17, flexDirection: "row", backgroundColor: page().water, boxShadow: "0 2px 10px rgba(0, 0, 0, 0.25)" }}>
          <Each of={quick()} key={(d) => d.id}>{(d) => <Act bare title={d().title} symbol={d().symbol} onPress={() => perform(d().run)} />}</Each>
        </View>
      </If>
    </View>
  );
}

function Large(props: { shot: Shot; play: () => void }) {
  const room = signal({ width: 0, height: 0 });
  const small = resource(() => picture(props.shot.path));
  const large = resource(() => ask<string>("large", props.shot.path));
  /** 只缩不放，小图不会糊。 */
  const fit = () => {
    const [w, h] = [props.shot.width || 1600, props.shot.height || 1000];
    const by = Math.min(1, room().width / w, room().height / h);
    return { width: w * by, height: h * by };
  };
  return (
    <View style={{ flex: 1, alignSelf: "stretch", alignItems: "center", justifyContent: "center" }} onLayout={({ bounds }) => room.set(bounds.size)}>
      <If when={large() || small()} else={<If when={large() === "" || large.error()}><Nothing symbol="photo" title={say("无法读取这张图片", "Couldn’t read this image")} /></If>}>
        {(src) => <Image src={src()} accessibilityLabel={nameOf(props.shot.path)} style={{ ...fit(), borderRadius: 6, objectFit: "contain" }} />}
      </If>
      <If when={props.shot.video}>
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 18, alignItems: "center" }}><Act strong title={say("播放", "Play")} symbol="play.fill" onPress={props.play} /></View>
      </If>
    </View>
  );
}
