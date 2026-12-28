// 放到桌面上的卡片：和首页上的是同一张，铺在桌面图标那一层，不挡应用窗口。按住上面那条能拖，位置记得住。
import { effect, signal, Storage, untracked, View } from "nsh";
import { displays, Window, type WindowRef } from "nsh/desktop";
import { cardHeight, SIZE, targetOf } from "../home";
import { pickRow, run } from "../runner";
import { glass } from "../state";
import { commands, seen, toolOf } from "../tools";
import { Card, itemsOf } from "./Home";
import { Texture } from "./Texture";

interface Spot { tool: string; x: number; y: number }
const KEY = "desktop";
const WIDTH = (SIZE.width - SIZE.gap) / 2;
const EDGE = 24;
const spots = signal<Spot[]>([]);
const windows = new Map<string, WindowRef>();

export const onDesktop = (tool: string) => spots().some((spot) => spot.tool === tool);
function save(next: Spot[]): void {
  spots.set(next);
  void Storage.setItem(KEY, JSON.stringify(next));
}
const heightOf = (tool: string) => {
  const one = toolOf(tool);
  return one ? cardHeight(one.widget === "list", itemsOf(one).length, 4) : SIZE.head;
};
/** 屏幕拔掉了、分辨率变了，也不能跑到看不见的地方。 */
export function keepInside(spot: { x: number; y: number }, size: { width: number; height: number }, areas: { origin: { x: number; y: number }; size: { width: number; height: number } }[]): { x: number; y: number } {
  const seen = areas.some(({ origin: o, size: s }) => spot.x + size.width / 2 >= o.x && spot.x + size.width / 2 < o.x + s.width && spot.y >= o.y && spot.y + SIZE.head <= o.y + s.height);
  const area = areas[0];
  if (seen || !area) return spot;
  const into = (at: number, from: number, room: number) => Math.max(from, Math.min(at, from + Math.max(0, room)));
  return { x: into(spot.x, area.origin.x, area.size.width - size.width), y: into(spot.y, area.origin.y, area.size.height - size.height) };
}
export function toggleDesktop(tool: string): void {
  if (onDesktop(tool)) return save(spots().filter((spot) => spot.tool !== tool));
  const area = displays()[0]?.visibleBounds;
  if (!area) return;
  // 从右上角往下排
  const used = spots().reduce((sum, spot) => sum + heightOf(spot.tool) + SIZE.gap, 0);
  save([...spots(), { tool, x: area.origin.x + area.size.width - WIDTH - EDGE, y: area.origin.y + EDGE + (used % Math.max(1, area.size.height - 2 * EDGE - heightOf(tool))) }]);
}

function open(spot: Spot): void {
  const size = { width: WIDTH, height: heightOf(spot.tool) };
  const at = keepInside(spot, size, displays().map((d) => d.visibleBounds));
  const window = Window.open(() => <Held tool={spot.tool} />, {
    id: `desktop-${spot.tool}`, kind: "popup", level: "desktopIcon", workspaces: "all", activate: false, closeOnBlur: false, closeOnEscape: false, transparent: true, resizable: false,
    defaultPosition: at, defaultSize: size,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  window.on("boundsChange", ({ bounds: { origin } }) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const now = spots().find((one) => one.tool === spot.tool);
      if (now && (now.x !== origin.x || now.y !== origin.y)) save(spots().map((one) => (one === now ? { ...one, x: origin.x, y: origin.y } : one)));
    }, 400);
  });
  windows.set(spot.tool, window);
}
function Held(props: { tool: string }) {
  effect(() => windows.get(props.tool)?.setBounds({ size: { width: WIDTH, height: heightOf(props.tool) } }));
  const act = (key: string) => {
    const target = targetOf(key);
    if (target.kind === "row") pickRow(target.tool, target.id);
    else if (target.kind === "command") run(target.id);
  };
  return (
    <If when={toolOf(props.tool)}>
      {(tool) => (
        <View desktop={{ windowDrag: true }} style={{ flex: 1, ...glass(), borderRadius: 18 }}>
          <Texture />
          <Card
            tool={tool()} box={{ tool: props.tool, x: 0, y: 0, width: WIDTH, height: heightOf(props.tool), across: 4 }} selected={null} front={null} editing={false} bare
            act={act}
            open={(one) => { const view = seen(one).find((c) => c.mode === "view") ?? seen(one)[0]; if (view) run(view.id); }}
            dropped={() => {}}
          />
        </View>
      )}
    </If>
  );
}
/** 工具停用、删掉时卡片先收起来，装回来、打开了又在原来的地方。 */
export function startDesktop(): void {
  void Storage.getItem(KEY).then((kept) => spots.set(JSON.parse(kept ?? "[]") as Spot[])).catch(() => spots.set([]));
  effect(() => {
    const wanted = spots().filter((spot) => { const tool = toolOf(spot.tool); return tool?.enabled && tool.widget && !tool.problem; });
    untracked(() => {
      for (const [tool, window] of windows) {
        if (wanted.some((spot) => spot.tool === tool)) continue;
        windows.delete(tool);
        window.close();
      }
      for (const spot of wanted) if (!windows.has(spot.tool)) open(spot);
    });
  });
}
