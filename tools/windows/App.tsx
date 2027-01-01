import { AtlasError, files, commands as own, type FrontWindow, menuBar, type Moved, type OpenWindow, type Rect, say, saveSetting, setting, type Snapped, toast, tool, windows, openWindow, working,
} from "atlas-sdk";
import { cleanup, effect } from "nsh";
import { allSaved, Custom, loadSaved, savedById } from "./Custom";
import { edges } from "./Drag";
import { zonesOf } from "./edges";
import { Glance } from "./Glance";
import { closeMap, mapOpen, showMap } from "./KeyMap";
import { refreshKeys } from "./keys";
import { allLayouts, ATLAS, current, followDisplays, keepLayout, layoutById, layoutsReady, nameFor, newId, restoreLayout, sayDone } from "./sets";
import { type Again, FRAMES, leftover, type Memory, otherHalf, type Plan, placeSaved, plan, previewOf, remember, type Saved, shortfall, sideways, THROWS, tiles, underneath, untouched } from "./moves";
import { clearOnTop, toggleOnTop } from "./onTop";
import { fromRectangle } from "./rectangle";
import { type Around, Studio } from "./Studio";

const memories = new Map<number, Memory>();
const keep = (id: number, memory: Memory) => {
  memories.delete(id);
  memories.set(id, memory);
  // 窗口关了系统不会告诉我们，只留最近的
  if (memories.size > 200) memories.delete(memories.keys().next().value!);
};

const REASONS: Record<string, [string, string]> = {
  "window:none": ["没有找到正在用的窗口", "No window to move"],
  "window:gone": ["窗口已关闭", "The window is closed"],
  "window:fullscreen": ["窗口处于全屏状态，请先退出全屏", "The window is full screen. Exit full screen first"],
  "window:neighbour": ["该侧连接着另一台显示器，无法收起窗口", "There is another display on that side, so the window can’t be tucked away"],
  "window:fixed": ["此窗口无法移动", "This window can’t be moved"],
};

function explain(error: unknown): string | null {
  if (!(error instanceof AtlasError)) return String(error);
  const reason = Object.entries(REASONS).find(([key]) => error.detail.includes(key))?.[1];
  if (reason) return say(...reason);
  if (error.code === "system" && error.detail === "partial") return say("系统未允许 Atlas 移动此应用的窗口", "macOS doesn’t let Atlas move this app’s windows");
  return error.code === "failed" ? error.detail : null; // 缺权限时 Atlas 自己会说明
}

/** 没放准就说一声；放准了是 `true`。 */
function report(front: FrontWindow, moved: Moved): boolean {
  const short = shortfall(moved);
  if (short === "stuck") toast(say(`${front.name}的窗口未移动`, `${front.name}’s window didn’t move`), true);
  else if (short) {
    const size = Math.round(moved.bounds[short === "width" ? 2 : 3]);
    toast(
      short === "width"
        ? say(`${front.name}的最小宽度为 ${size}，无法放入，已尽量靠边放置`, `${front.name} can’t be narrower than ${size}, so it was placed as close as possible`)
        : say(`${front.name}的最小高度为 ${size}，无法放入，已尽量靠边放置`, `${front.name} can’t be shorter than ${size}, so it was placed as close as possible`),
    );
  }
  return !short;
}

/** 做一件和正在用的窗口有关的事；做不成就说明。 */
async function withFront(run: (front: FrontWindow) => Promise<unknown>, find: () => Promise<FrontWindow | null> = windows.front): Promise<void> {
  try {
    const front = await find();
    if (!front) return toast(say("后面没有其他窗口", "There is no other window behind this one"), true);
    if (ignored().includes(front.app)) return toast(say(`${front.name}在“忽略的应用”中`, `${front.name} is in “Ignored apps”`));
    await run(front);
  } catch (error) {
    const reason = explain(error);
    if (reason) toast(reason, true);
  }
}

async function put(front: FrontWindow, next: Plan): Promise<boolean> {
  const moved = await windows.move(front.id, next.to);
  keep(front.id, remember(memories.get(front.id), moved, next));
  return report(front, moved);
}

/** 刚一起整理过的那些窗口，还原其中一个就全部还原。 */
let together = new Set<number>();
async function restoreAll(front: FrontWindow): Promise<boolean> {
  if (!together.has(front.id) || !untouched(memories.get(front.id), front.bounds)) return false;
  const stuck: string[] = [];
  for (const window of await windows.list()) {
    const memory = together.has(window.id) ? untouched(memories.get(window.id), window.bounds) : undefined;
    if (!memory) continue; // 整理以后用户自己动过，不管
    try {
      if (shortfall(await windows.move(window.id, { bounds: memory.original }))) stuck.push(window.name);
      memories.delete(window.id);
    } catch (error) {
      if (error instanceof AtlasError && error.code !== "failed") throw error;
      stuck.push(window.name);
    }
  }
  together = new Set();
  if (stuck.length) toast(say(`以下窗口未能恢复到原位：${[...new Set(stuck)].join("、")}`, `Couldn’t restore exactly: ${[...new Set(stuck)].join(", ")}`));
  return true;
}

const move = (command: string, find?: () => Promise<FrontWindow | null>) => withFront(async (front) => {
  if (command === "restore" && (await restoreAll(front))) return;
  const rest = sideways(command) ? leftover(command, front, await here(front), size("gap"), size("margin")) : null;
  const next = plan(command, front, memories.get(front.id), size("gap"), size("margin"), setting<Again | undefined>("again"), rest);
  if (!next) return toast(command === "restore" ? say("没有可还原的位置", "Nothing to restore") : say("只有一块屏幕", "There is only one display"));
  await put(front, next);
  if (command === "restore") memories.delete(front.id);
}, find);

const flip = () => withFront(async (front) => {
  const next = underneath(front, (await windows.list()).filter((w) => !ignored().includes(w.app)));
  if (!next) return toast(say("这个位置只有一个窗口", "There is only one window here"));
  await windows.raise(next.id);
});

const useSaved = (id: string) => withFront(async (front) => {
  await loadSaved();
  const saved = savedById(id);
  if (saved) await put(front, placeSaved(saved, front, size("gap"), size("margin")));
});

const pickArea = () => withFront(async (front) => {
  const frame = await windows.grid(front.screens[front.screen]!.area, 6, 4);
  if (frame) await put(front, { to: { frame, gap: size("gap"), margin: size("margin") }, command: "grid", step: 0, frame });
});

/**
 * 大窗口要的：屏幕多大，它后面最靠前的那个窗口，和别的窗口占着哪。没有权限是 `null`。
 * 大窗口自己在最前面时，`front` 说的是 Atlas；窗口列表从前往后排，第一个别的应用的，就是用户刚才在用的。
 */
async function around(): Promise<Around | null> {
  const { allowed, systemSnap } = await windows.status();
  if (allowed === "none") return null;
  const front = await windows.front();
  const [next, ...rest] = (await windows.list()).filter((w) => w.app !== front.app && !ignored().includes(w.app));
  const others = rest.map(({ screen, bounds: [x, y, w, h] }) => {
    const [ax, ay, aw, ah] = front.screens[screen]?.area ?? [0, 0, 1, 1];
    return { screen, frame: [(x - ax) / aw, (y - ay) / ah, w / aw, h / ah] as Rect };
  });
  return { screens: front.screens, screen: next?.screen ?? front.screen, behind: next ? { ...next, screens: front.screens } : null, others: others.reverse(), system: systemSnap };
}
const behind = async () => (await around())?.behind ?? null;
const placeBehind = (saved: Saved, screen: number) => withFront(async (front) => {
  const next = placeSaved(saved, { ...front, screen }, size("gap"), size("margin"));
  if ("frame" in next.to) next.to.screen = screen;
  await put(front, next);
}, behind);

/** 本屏的窗口，不算不管的应用。 */
const here = async (front: FrontWindow): Promise<OpenWindow[]> =>
  (await windows.list()).filter((w) => w.screen === front.screen && !ignored().includes(w.app));

const arrange = (sideBySide: boolean, find?: () => Promise<FrontWindow | null>) => withFront(async (front) => {
  const all = await here(front);
  const [, , width, height] = front.screens[front.screen]!.area;
  const places = tiles(all.length, sideBySide, width >= height);
  const failed: string[] = [];
  together = new Set(all.map((w) => w.id));
  for (const [i, window] of all.entries()) {
    const frame = places[i]!;
    const to = { frame, gap: size("gap"), margin: size("margin"), screen: front.screen };
    try {
      const moved = await windows.move(window.id, to);
      keep(window.id, remember(memories.get(window.id), moved, { to, command: "tile", step: 0, frame }));
      if (shortfall(moved)) failed.push(window.name);
    } catch (error) {
      if (error instanceof AtlasError && error.code !== "failed") throw error;
      failed.push(window.name);
    }
  }
  if (failed.length) toast(say(`以下窗口未能准确放置：${[...new Set(failed)].join("、")}`, `Couldn’t place exactly: ${[...new Set(failed)].join(", ")}`));
}, find);

const minimizeAll = () => withFront(async (front) => {
  for (const window of await here(front)) await windows.minimize(window.id);
});

async function unstash(): Promise<void> {
  if (!(await windows.unstash())) toast(say("没有收起的窗口", "No tucked-away windows"));
}

async function importRectangle(): Promise<void> {
  const file = await files.open(["json"]);
  if (!file) return;
  const found = fromRectangle(file.text);
  if (!found || !Object.keys(found.keys).length) return toast(say(`${file.name} 不是 Rectangle 导出的设置文件`, `${file.name} isn’t a Rectangle settings file`), true);
  if (!(await own.setHotkeys(found.keys))) return;
  const count = Object.keys(found.keys).length;
  const names = found.skipped.slice(0, 4).join("、") + (found.skipped.length > 4 ? "…" : "");
  const rest = names ? say(`，Atlas 不支持：${names}`, `. Not supported in Atlas: ${names.replaceAll("、", ", ")}`) : "";
  if (found.gap) await saveSetting("gap", Math.min(40, Math.round(found.gap)));
  const gap = found.gap ? say(`。间距已设为 ${Math.min(40, Math.round(found.gap))}`, `. The gap is now ${Math.min(40, Math.round(found.gap))}`) : "";
  toast(say(`已导入 ${count} 个快捷键${rest}${gap}`, `Shortcuts imported: ${count}${rest}${gap}`));
}

/** 用鼠标贴到半屏以后，问另一半放什么。已经有窗口在那了就不问。 */
async function fillOther({ id, target }: Snapped): Promise<void> {
  if (!target) return;
  const { screens } = await windows.front();
  const [x, y] = [target[0] + target[2] / 2, target[1] + target[3] / 2];
  const area = screens.map((s) => s.area).find((a) => x >= a[0] && x < a[0] + a[2] && y >= a[1] && y < a[1] + a[3]);
  const other = area && otherHalf(target, area, size("gap"), size("margin"));
  if (!other) return;
  const slack = size("gap") + size("margin") + 4;
  const filled = (await windows.list()).some((w) => w.id !== id && w.bounds.every((n, i) => Math.abs(n - other.area[i]!) <= 2 * slack));
  if (filled) return;
  const chosen = await windows.assist(id, other.area);
  if (chosen === null) return;
  const to = { frame: other.frame, gap: size("gap"), margin: size("margin"), screen: screens.findIndex((s) => s.area === area) };
  const moved = await windows.move(chosen, to);
  keep(chosen, remember(memories.get(chosen), moved, { to, command: "edge", step: 0, frame: other.frame }));
}

const size = (id: "gap" | "margin") => Math.min(200, Math.max(0, Number(setting(id)) || 0));
const ignored = () => setting<string[] | undefined>("ignore") ?? [];

/** 没做成就说明；缺权限时 Atlas 自己会说。 */
async function tell(run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (error) {
    const reason = explain(error);
    if (reason) toast(reason, true);
  }
}
const useLayout = (id: string) => tell(async () => {
  await layoutsReady();
  const layout = layoutById(id);
  if (!layout) return toast(say("此布局已删除", "This layout was deleted"), true);
  const done = await working(say(`正在恢复“${layout.title}”`, `Restoring “${layout.title}”`), restoreLayout(layout, ignored()));
  toast(sayDone(done), !done.moved);
});
/** 不打开大窗口，直接记下现在的窗口；名字先用应用的名字。 */
const saveLayout = () => tell(async () => {
  await layoutsReady();
  const { slots } = await current(ignored());
  if (!slots.length) return toast(say("当前没有打开的窗口", "No windows are open"), true);
  const title = nameFor(slots);
  if (!(await keepLayout({ id: newId(), title, windows: slots }))) return toast(say("未能保存。位置和布局最多共 100 个", "Couldn’t save. You can keep up to 100 positions and layouts in total"), true);
  toast(say(`已将 ${slots.length} 个窗口保存为“${title}”，可在“布局”页面重命名或设置快捷键`, `Saved as “${title}”. Windows: ${slots.length}. Rename it or set a shortcut under Layouts`));
});
/** 用户自己做的命令：存的位置，或者整套布局。 */
const useOwn = (id: string) => (id.startsWith("layout-") ? useLayout(id) : useSaved(id));

/** 从菜单栏小窗里点的：小窗一般不抢最前面；真抢了，就用它后面那个。 */
const under = async () => {
  const front = await windows.front();
  return front.app === ATLAS ? behind() : front;
};
async function leaveAlone(app: { id: string; name: string }): Promise<void> {
  const on = !ignored().includes(app.id);
  await saveSetting("ignore", on ? [...ignored(), app.id] : ignored().filter((id) => id !== app.id));
  toast(on ? say(`将不再移动${app.name}的窗口`, `Atlas will ignore ${app.name}`) : say(`已允许移动${app.name}的窗口`, `Atlas can move ${app.name} again`));
}
menuBar.panel(() => (
  <Glance
    look={async () => {
      await Promise.all([loadSaved(), layoutsReady().catch(() => null)]);
      if ((await windows.status()).allowed === "none") return null;
      return under();
    }}
    saved={allSaved()}
    move={(command) => { menuBar.close(); return move(command, under); }}
    draw={(frame) => { menuBar.close(); return withFront((front) => put(front, { to: { frame, gap: size("gap"), margin: size("margin") }, command: "grid", step: 0, frame }), under); }}
    use={(saved) => { menuBar.close(); return withFront((front) => put(front, placeSaved(saved, front, size("gap"), size("margin"))), under); }}
    tile={(sideBySide) => { menuBar.close(); return arrange(sideBySide, under); }}
    layouts={allLayouts()}
    layout={(id) => { menuBar.close(); return useLayout(id); }}
    leave={(app) => { menuBar.close(); return leaveAlone(app); }}
    more={() => { menuBar.close(); return openWindow("studio"); }}
  />
), { width: 300 });

/** 自己画的、能写成屏幕比例的位置。按住 `⇧` 拖和屏幕边只认这些。 */
const areas = () => allSaved().flatMap((one) => ("frame" in one ? [one.frame] : []));
/** 叫出键位图：开着就收起。先记下现在的窗口，图开着时它可能不在最前面。 */
const keyMap = () => {
  if (mapOpen()) return closeMap();
  return withFront(async (front) => {
    await Promise.all([loadSaved(), layoutsReady().catch(() => null), refreshKeys()]);
    const { area } = front.screens[front.screen]!;
    const find = async () => front;
    showMap({
      front,
      extras: [...allSaved().map((one) => ({ id: one.id, title: one.title, frame: previewOf(one, area) })), ...allLayouts().map(({ id, title }) => ({ id, title }))],
      choose(id) {
        closeMap();
        if (allLayouts().some((one) => one.id === id)) return useLayout(id);
        const saved = savedById(id);
        return saved ? withFront((one) => put(one, placeSaved(saved, one, size("gap"), size("margin"))), find) : move(id, find);
      },
    });
  });
};

const placing = [
  ...Object.keys(FRAMES), "height", "width", "move-left", "move-right", "move-up", "move-down", "center", "restore", "next-screen", "previous-screen",
];
tool({
  ...Object.fromEntries(placing.map((id) => [id, { run: () => (closeMap(), move(id)) }])),
  keys: { run: keyMap },
  grid: { run: pickArea },
  flip: { run: flip },
  tile: { run: () => arrange(false) },
  columns: { run: () => arrange(true) },
  "full-screen": { run: () => withFront((front) => windows.fullScreen(front.id)) },
  "minimize-all": { run: minimizeAll },
  stash: { run: () => withFront((front) => windows.stash(front.id)) },
  unstash: { run: unstash },
  studio: {
    window: { title: () => say("窗口管理", "Window management"), width: 1120, height: 740, minWidth: 900, minHeight: 540, view: (input) => (
      <Studio open={input.id === "settings" ? "feel" : input.id === "layouts" ? "layouts" : undefined} ignored={ignored()} look={around} place={placeBehind} run={(command) => move(command, behind)} back={() => move("restore", behind)} rectangle={importRectangle} />
    ) },
  },
  custom: { view: () => <Custom place={(saved) => withFront((front) => put(front, placeSaved(saved, front, size("gap"), size("margin"))))} /> },
  layouts: { run: () => openWindow("studio", { id: "layouts" }) },
  "layout-save": { run: saveLayout },
  "on-top": { run: toggleOnTop },
  "on-top-clear": { run: clearOnTop },
  "import-rectangle": { run: importRectangle },
}, () => {
  effect(() => {
    if (setting("displays") !== true) return;
    cleanup(followDisplays(ignored, (moved) => toast(say(`显示器已更改，${moved} 个窗口已恢复到原来的位置`, `Displays changed. Windows restored: ${moved}`))));
  });
  void loadSaved();
  effect(() => {
    windows.snap({
      zones: setting("edge") ? zonesOf(edges(), allSaved()) : [], center: !!setting("center"), areas: setting("areas") ? areas() : [], hold: !!setting("hold"), throw: setting("throw") ? THROWS : {}, swipe: !!setting("swipe"), drag: setting<string | undefined>("drag") ?? "",
      link: !!setting("link"), gap: size("gap"), margin: size("margin"), ignore: ignored(),
    }).catch((error: unknown) => console.warn(String(error)));
  });
  // 用户按着 ⌃⌥ 不动才出，松开就收
  let holding = false;
  windows.onHold((on) => {
    holding = on;
    if (!on) return closeMap(true);
    void refreshKeys().then(() => windows.front().catch(() => null)).then((front) => { if (holding && !mapOpen()) showMap({ front, extras: [] }); });
  });
  windows.onSnapped((result) => {
    const { id, before, bounds, target, error, by } = result;
    if (by === "center" && !error) return; // 只差几点，不当成放了一次
    if (error || !before || !bounds || !target) return toast(explain(new AtlasError("failed", error ?? "")) ?? "", true);
    const seen = memories.get(id);
    if (by === "link") return void (seen && keep(id, { ...seen, last: bounds }));
    keep(id, remember(seen, { before, bounds, target }, { to: { bounds }, command: "edge", step: 0 }));
    if (setting("assist")) fillOther(result).catch((error: unknown) => console.warn(String(error)));
  });
}, useOwn, () => openWindow("studio", { id: "settings" }));
