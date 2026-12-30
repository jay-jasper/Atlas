// 主窗口：照片墙，图是主角，按天分段，每行一样高、铺满整行。双击或空格看大图。设置是它的一页。
import { accent, Act, BAR, Desk, DeskBar, fade, files, Nothing, page, perform, say, SearchBox, SideHead, SideItem, Symbol, toast } from "atlas-sdk";
import { computed, Image, type InputRef, keymap, List, type ListRef, type PressEvent, resource, signal, Text, View } from "nsh";
import { AlertDialog, Slider, TitleBar } from "nsh/base";
import { currentWindow, Menu } from "nsh/desktop";
import { type Goal, hand, open as openGoals } from "../shared/hand";
import { saved } from "../shared/saved";
import { sizeText } from "../shared/units";
import { beautify, edit, pin, readText, redact, shoot } from "./flow";
import { Setup } from "./Setup";
import { ask, load, picture, putBack, shots, stars, texts, toggleStar, trash, trashed, unread } from "./shots";
import { beside, layOut, matching, nameOf, type Shot, sourceOf, type Tile } from "./wall";

const GAP = 8;
const EDGE = 18;
const WEEK = 7 * 86_400_000;
const height = saved("height", 190);

/** 侧栏里挑的：固定的几样，或者 `from:` 加来源。 */
const KINDS = {
  all: { title: () => say("全部", "All"), symbol: "photo.on.rectangle.angled", has: () => true },
  recent: { title: () => say("最近 7 天", "Last 7 days"), symbol: "clock", has: (s: Shot) => s.at > Date.now() - WEEK },
  starred: { title: () => say("收藏", "Starred"), symbol: "star", has: (s: Shot) => stars().includes(s.path) },
  image: { title: () => say("图片", "Images"), symbol: "photo", has: (s: Shot) => !s.video },
  video: { title: () => say("录像", "Videos"), symbol: "video", has: (s: Shot) => s.video },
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
  [() => say("截一个窗口", "Capture a window"), () => shoot("window")],
  [() => say("截整块屏幕", "Capture the whole screen"), () => shoot("screen")],
  [() => say("延时截图", "Capture after a delay"), () => shoot("timer")],
  [() => say("滚动截图", "Scrolling capture"), () => shoot("area", { goal: "w" })],
  [() => say("认出屏幕上的字", "Read text on screen"), () => shoot("area", { goal: "t" })],
  [() => say("打码屏幕上的一块", "Redact part of the screen"), () => shoot("area", { goal: "x" })],
];
const SETTINGS = "settings";
/** 名字开头是我们自己起的，中英文都认；别的（用户改过名字开头的）用相机。 */
const MADE: [RegExp, string][] = [[/^(长截图|Long|Scroll)/i, "arrow.up.and.down.text.horizontal"], [/^(美化|Beaut)/i, "wand.and.stars"], [/^(已打码|Redact)/i, "eye.slash"], [/^(录屏|Record|Screen rec)/i, "record.circle"], [/^$/, "tray.and.arrow.down"]];
const symbolOf = (name: string) => MADE.find(([like]) => like.test(name))?.[1] ?? "camera.viewfinder";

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
  const sources = computed(() => {
    const counts = new Map<string, number>();
    for (const s of all()) counts.set(sourceOf(s), (counts.get(sourceOf(s)) ?? 0) + 1);
    return [...counts].map(([name, n]) => ({ name, n })).sort((a, b) => Number(!a.name) - Number(!b.name) || b.n - a.n);
  });
  const found = computed(() => {
    const at = place();
    if (at === SETTINGS) return [];
    const has = at.startsWith("from:") ? (s: Shot) => sourceOf(s) === at.slice(5) : KINDS[at as Kind].has;
    return matching(all().filter(has), text() ? texts() : {}, text());
  });
  const lines = computed(() => layOut(found(), Math.max(200, width() - EDGE * 2), height(), GAP));
  const chosen = computed(() => {
    const on = new Set(picked());
    return on.size ? found().filter((s) => on.has(s.path)) : [];
  });
  const open = computed(() => found().find((s) => s.path === viewing()));
  const targets = () => (open() ? [open()!] : chosen());
  const title = () => (place() === SETTINGS ? say("设置", "Settings") : place().startsWith("from:") ? place().slice(5) || say("其他来源", "Other sources") : KINDS[place() as Kind].title());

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
    toast(say(`已存到“${nameOf(folder)}”`, `Saved to “${nameOf(folder)}”`));
  };
  const drop = async (all: Shot[]) => {
    const { action } = await AlertDialog.show({
      title: all.length === 1 ? say("把这张移到废纸篓？", "Move this item to the Trash?") : say(`把这 ${all.length} 张移到废纸篓？`, `Move ${all.length} items to the Trash?`),
      description: say("移走以后还能放回来", "You can put them back afterwards"),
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
    if (left) toast(say(`有 ${left} 张没能移走`, `Couldn’t move ${left} items`), true);
  };
  /** 能对这几张做的事。前几件直接放在外面，其余在菜单里。 */
  const deeds = (all: Shot[]): Deed[] => {
    const one = all.length === 1 && !all[0]!.video;
    const path = all[0]!.path;
    const own = (id: string, title: string, symbol: string, run: () => unknown) => (one ? [{ id, title, symbol, run }] : []);
    const other = (id: Goal, title: string, symbol: string) => (goals()?.includes(id) ? [{ id, title, symbol, run: () => hand(id, all.map((s) => s.path)) }] : []);
    return [
      { id: "copy", title: say("复制", "Copy"), symbol: "doc.on.doc", key: "mod+c", run: async () => { await ask("copy", ...all.map((s) => s.path)); toast(say("已复制", "Copied")); } },
      ...own("edit", say("标注", "Annotate"), "pencil.tip.crop.circle", () => edit(path)),
      { id: "save", title: say("存到别处", "Save to…"), symbol: "folder", key: "mod+s", run: () => save(all) },
      { id: "star", title: all.every((s) => stars().includes(s.path)) ? say("取消收藏", "Unstar") : say("收藏，不会被清掉", "Star, never clean up"), symbol: all.every((s) => stars().includes(s.path)) ? "star.fill" : "star", key: "mod+d", run: () => toggleStar(all.map((s) => s.path)) },
      ...own("pin", say("贴在屏幕上", "Pin to screen"), "pin", () => pin(path)),
      ...own("text", say("认出文字", "Read text"), "text.viewfinder", () => readText([path])),
      ...own("redact", say("自动打码", "Redact"), "eye.slash", () => redact(path)),
      ...own("beautify", say("美化", "Beautify"), "wand.and.stars", () => beautify(path)),
      ...(one ? other("l", say("翻译", "Translate"), "character.bubble") : []),
      ...other("q", say("拿去问 AI", "Ask AI"), "bubble.left.and.text.bubble.right"),
      ...other("u", say("上传", "Upload"), "icloud.and.arrow.up"),
      ...(all.length === 1 ? [{ id: "open", title: say("用默认应用打开", "Open in default app"), symbol: "arrow.up.forward.app", key: "mod+o", run: () => ask("open", all[0]!.path) }] : []),
      { id: "reveal", title: say("在访达里显示", "Show in Finder"), symbol: "magnifyingglass", key: "mod+shift+f", run: () => ask("reveal", ...all.map((s) => s.path)) },
      { id: "trash", title: say("移到废纸篓", "Move to Trash"), symbol: "trash", key: "mod+backspace", run: () => drop(all) },
    ];
  };
  const menu = (all: Shot[], at?: { x: number; y: number }) =>
    void Menu.popup(deeds(all).flatMap((d) => [...(d.id === "trash" ? [{ type: "separator" as const }] : []), { label: d.title, onSelect: () => void perform(d.run) }]), at);
  const Deeds = () => {
    const outside = ["copy", "edit", "save"];
    const now = () => deeds(targets());
    const find = (id: string) => now().find((d) => d.id === id)!;
    return (
      <If when={targets().length}>
        <Each of={now().filter((d) => outside.includes(d.id))} key={(d) => d.id}>
          {(d) => <Act title={d().title} symbol={d().symbol} strong={d().id === "copy"} onPress={() => perform(() => find(d().id).run())} />}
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
  keymap.bind("mod+z", () => trashed().length && void perform(putBack), here);
  keymap.bind("mod+f", () => { if (place() === SETTINGS) go("all"); viewing.set(null); box?.focus(); }, { scope: "window", when: "always" });
  keymap.bind("escape", () => (viewing() ? viewing.set(null) : picked().length ? picked.set([]) : text.set("")), { scope: "window", when: "always" });
  keymap.bind("space", () => (viewing() ? viewing.set(null) : chosen().length && viewing.set(chosen().at(-1)!.path)), { ...quiet, overFocused: "pointer" });
  for (const [key, by] of [["left", -1], ["right", 1]] as const) keymap.bind(key, () => step(by), { ...quiet, repeat: true });
  for (const [key, by] of [["up", -1], ["down", 1]] as const) keymap.bind(key, () => climb(by), { ...quiet, repeat: true });

  const note = () => {
    if (!shots()) return "";
    const count = say(`${found().length} 张`, `${found().length} items`);
    return text() && unread() ? say(`${count}，还有 ${unread()} 张没认完字`, `${count}, still reading text in ${unread()}`) : count;
  };
  return (
    <View style={{ flex: 1 }}>
      <Desk
        sideWidth={186}
        side={
          <>
            <View role="tablist" style={{ gap: 2 }}>
              <Each of={kinds}>{(kind) => <SideItem title={KINDS[kind()].title()} symbol={KINDS[kind()].symbol} count={shots() ? all().filter(KINDS[kind()].has).length : undefined} on={place() === kind()} onPress={() => go(kind())} />}</Each>
            </View>
            <If when={sources().length > 1}>
              <SideHead>{say("从哪来的", "Made by")}</SideHead>
              <Each of={sources()} key={(one) => one.name}>
                {(one) => <SideItem title={one().name || say("其他来源", "Other sources")} symbol={symbolOf(one().name)} count={one().n} on={place() === `from:${one().name}`} onPress={() => go(`from:${one().name}`)} />}
              </Each>
            </If>
            <View style={{ marginTop: 14 }}><SideItem title={say("设置", "Settings")} symbol="gearshape" on={place() === SETTINGS} onPress={() => go(SETTINGS)} /></View>
          </>
        }
      >
        <If when={place() !== SETTINGS} else={<><DeskBar title={title()} /><Setup /></>}>
          <DeskBar title={title()} note={note()}>
            <Zoom />
            <SearchBox handle={(node) => (box = node)} label={say("搜图里的字", "Search text in images")} width={190} value={text()} onChange={(v) => { text.set(v); picked.set([]); }} />
            <Act strong title={say("截图", "Capture")} symbol="camera.viewfinder" onPress={() => perform(() => shoot("area"))} />
            <Act bare title={say("别的截法", "Other ways to capture")} symbol="chevron.down" onPress={() => void Menu.popup(WAYS.map(([name, run]) => ({ label: name(), onSelect: () => void perform(run) })))} />
          </DeskBar>
          <View style={{ flex: 1 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
            <If when={lines().length} else={
              <If when={shots() || failed()}>
                <If when={failed()} else={
                  <Nothing
                    symbol={text() ? "text.magnifyingglass" : "photo.on.rectangle.angled"}
                    title={text() ? say("没有哪张图上有这些字", "No image has that text") : all().length ? say("这里还没有图", "Nothing here yet") : say("墙还空着", "The wall is still empty")}
                    note={text() ? (unread() ? say(`还有 ${unread()} 张没认完字，等一会儿再看`, `Still reading text in ${unread()} images. Check back soon`) : undefined) : all().length ? undefined : say("截一张图，它就会挂在这里。放进“图片/Atlas”文件夹的图也算", "Take a screenshot and it hangs here. Images you put in Pictures/Atlas count too")}
                  >
                    <If when={!text() && !all().length}><Act strong title={say("框一张", "Capture an area")} symbol="camera.viewfinder" onPress={() => perform(() => shoot("area"))} /></If>
                  </Nothing>
                }>
                  {(why) => <Nothing symbol="exclamationmark.triangle" title={say("截图文件夹读不出来", "Couldn’t read the captures folder")} note={why()}><Act title={say("再试一次", "Try again")} onPress={refresh} /></Nothing>}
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
                      <Act strong title={say("放回来", "Put back")} symbol="arrow.uturn.backward" onPress={() => perform(putBack)} />
                      <Act bare title={say("知道了", "Dismiss")} symbol="xmark" onPress={() => trashed.set([])} />
                    </>
                  }>
                    <Text style={{ marginRight: 6, fontSize: 13, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{chosen().length === 1 ? shapeOf(chosen()[0]!) || when(chosen()[0]!.at) : say(`选了 ${chosen().length} 张`, `${chosen().length} selected`)}</Text>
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
              <Act bare title={say("回到墙上", "Back to the wall")} symbol="chevron.left" onPress={() => viewing.set(null)} />
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{nameOf(shot().path)}</Text>
                <Text style={{ fontSize: 11, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{say(`第 ${found().indexOf(shot()) + 1} 张，共 ${found().length} 张   ${[shapeOf(shot()), sizeText(shot().size)].filter(Boolean).join("   ")}`, `${found().indexOf(shot()) + 1} of ${found().length}   ${[shapeOf(shot()), sizeText(shot().size)].filter(Boolean).join("   ")}`)}</Text>
              </View>
              <Deeds />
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

/** 图多大，记着下次还这样。 */
function Zoom() {
  return (
    <View style={{ gap: 7, flexDirection: "row", alignItems: "center" }}>
      <Symbol name="photo" size={10} />
      <Slider
        accessibilityLabel={say("图的大小", "Image size")}
        min={110} max={340} step={10} value={height()}
        onChange={({ value }) => void height.set(value as number)}
        style={{ width: 92 }}
        trackStyle={{ height: 20, justifyContent: "center" }}
        indicatorStyle={{ height: 4, borderRadius: 2, backgroundColor: page().shore }}
        rangeStyle={{ borderRadius: 2, backgroundColor: accent() }}
        thumbStyle={{ width: 14, height: 14, borderRadius: 7, backgroundColor: page().land, boxShadow: `0 0 0 1px ${fade(page().text, 0.2)}, 0 1px 3px rgba(0, 0, 0, 0.2)` }}
      />
      <Symbol name="photo" size={15} />
    </View>
  );
}

function Photo(props: { tile: Tile; height: number; on: boolean; starred: boolean; press: (event: PressEvent) => void; menu: (at: { x: number; y: number }) => void }) {
  const shot = () => props.tile.shot;
  const src = resource(() => picture(props.tile.shot.path));
  const mark = () => ({ position: "absolute", left: 7, height: 20, paddingHorizontal: 6, borderRadius: 10, flexDirection: "row", alignItems: "center", backgroundColor: page().water }) as const;
  return (
    <View
      role="option"
      accessibilityLabel={`${nameOf(shot().path)}，${when(shot().at)}`}
      accessibilityState={{ selected: props.on }}
      onPress={props.press}
      onContextMenu={({ pagePosition }) => props.menu(pagePosition)}
      hoverStyle={{ boxShadow: props.on ? `0 0 0 3px ${accent()}` : "0 6px 18px rgba(0, 0, 0, 0.2)" }}
      style={{ width: props.tile.width, height: props.height, borderRadius: 7, overflow: "hidden", backgroundColor: page().water, boxShadow: props.on ? `0 0 0 3px ${accent()}` : `0 0 0 1px ${fade(page().text, 0.08)}` }}
    >
      <If when={src()} else={
        <If when={src() === ""}><View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Symbol name={shot().video ? "video.slash" : "photo"} size={20} /></View></If>
      }>
        {(data) => <Image src={data()} fadeDuration={120} style={{ width: props.tile.width, height: props.height, objectFit: "cover", objectPosition: "top" }} />}
      </If>
      <If when={shot().video}><View style={{ ...mark(), bottom: 7 }}><Symbol name="play.fill" size={9} color={page().text} /></View></If>
      <If when={props.starred}><View style={{ ...mark(), top: 7 }}><Symbol name="star.fill" size={9} color={accent()} /></View></If>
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
      <If when={large() || small()} else={<If when={large() === "" || large.error()}><Nothing symbol="photo" title={say("这张读不出来", "Couldn’t read this one")} /></If>}>
        {(src) => <Image src={src()} accessibilityLabel={nameOf(props.shot.path)} style={{ ...fit(), borderRadius: 6, objectFit: "contain" }} />}
      </If>
      <If when={props.shot.video}>
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 18, alignItems: "center" }}><Act strong title={say("播放", "Play")} symbol="play.fill" onPress={props.play} /></View>
      </If>
    </View>
  );
}
