// 测试用的舞台：把面板放进普通窗口。正式的窗口在 `App.tsx`。
import { setBundled } from "../market";
import { host, mount, signal, Storage, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import command from "../../assets/command.svg";
import { loadLauncher } from "../launcher";
import { loadPrefs } from "../prefs";
import { loadPast, loadUsage } from "../search";
import { loadSums } from "../sums";
import { loadThings } from "../things";
import { attach, pauseTools, receive, run } from "../runner";
import { loadHome, setTools, type Tool } from "../tools";
import { Panel, type PanelHandle } from "./Panel";

const log = signal<string[]>([]);
const add = (line: string) => log.update((all) => [...all, line]);

const make = (id: string, title: string, keywords: string[] = []) => ({ id, title, icon: command.url, keywords });
const place = { id: "place", title: "地点", secret: false, options: [] };
const way = { id: "way", title: "怎么去", secret: false, options: [{ value: "walk", title: "走路" }, { value: "bus", title: "公交" }] };
const many = Array.from({ length: 12 }, (_, i) => make(`many/${i}`, `测试命令 ${i + 1}`));
const maps: Tool = { id: "maps", name: "地图", category: "launcher", enabled: true, commands: [{ ...make("maps/go", "查路线"), arguments: [place] }, { ...make("maps/by", "怎么走"), arguments: [place, way] }] };
const reader: Tool = { id: "reader", name: "朗读", category: "speech", enabled: true, commands: [{ ...make("reader/go", "念出来"), accepts: ["text"] }, { ...make("reader/shrink", "压小"), accepts: ["files"] }] };
const chat: Tool = { id: "atlas.chat", name: "AI 对话", category: "ai", enabled: true, commands: [{ ...make("atlas.chat/chat", "问 AI"), mode: "view", accepts: ["text"] }] };
const manager = (enabled: boolean): Tool => ({ id: "atlas.apps", name: "应用管理", category: "system", enabled, commands: [{ ...make("atlas.apps/desk", "应用管理"), mode: "window" }] });
const useTools = (stage?: string | null) =>
  setTools([
    { id: "windows", name: "窗口管理", category: "desktop", enabled: true, home: ["windows/right"], widget: ["windows/left", "windows/right"], commands: [{ ...make("windows/left", "左半屏", ["Left Half"]), preview: { frame: [0, 0, 0.5, 1] } }, make("windows/right", "右半屏", ["Right Half"])] },
    ...(stage === "fill" ? [maps] : []),
    ...(stage === "takes" ? [reader] : []),
    ...(stage === "chat" ? [chat] : []),
    ...(stage === "manager" || stage === "managerOff" ? [manager(stage === "manager")] : []),
    { id: "many", name: "很多命令", category: "developer", enabled: true, home: many.slice(0, 3).map((c) => c.id), commands: many },
    { id: "off", name: "取色", category: "color", enabled: false, commands: [make("off/pick", "吸取颜色")] },
    {
      id: "clips", name: "剪贴板", category: "clipboard-text", enabled: true, home: [], widget: "list",
      commands: [{ ...make("clips/list", "剪贴板历史"), mode: "view" }, { ...make("clips/new", "新建片段"), mode: "view", search: false }],
      results: true,
      permissions: [{ name: "selection.read", why: "算", sensitive: true, decision: "allowed" }, { name: "clipboard.read", why: "记下你复制的内容", sensitive: true, decision: null }],
    },
  ]);
void loadUsage();
void loadPrefs();
void loadPast();
void loadSums();
void loadLauncher();
void Storage.getItem("stage").then(async (stage) => {
  if (stage === "market") setBundled([{ ...maps, id: "atlas.ears", name: "蓝牙耳机" } as never]);
  if (stage === "early") useTools(); // 工具比摆法先读好
  await Promise.all([loadHome(), loadThings()]);
  if (stage !== "empty") useTools(stage);
});

let panel: PanelHandle | undefined;
attach(
  {
    showTool: (command) => panel?.showTool(command),
    openAi: () => {},
    openCard: (tool) => panel?.openCard(tool),
    close: () => add("关闭"),
    back: () => panel?.back(),
    showing: () => panel?.showing() ?? null,
    setQuery: (text) => panel?.setQuery(text),
    key: (key) => panel?.key(key),
    notify: (text) => add(`提示：${text}`),
    ask: () => add("弹出小窗"),
    progress: (text) => add(text === null ? "做完了" : `正在：${text}`),
    twice: () => {}, guide: () => add("授权引导"),
    picked: () => {}, queue: (state) => add(state ? `排队 ${state.left}` : "停止排队"),
    grid: () => add("格子"),
    assist: () => add("补另一半"),
    refused: (tool, permission) => add(`${tool} 没获准 ${permission}`),
  },
  (tool, name, data) => add(`${tool}<${name} ${JSON.stringify(data)}`),
);
// 测试冒充工具发来的事
host.on("tool", (event) => receive(event as unknown as Parameters<typeof receive>[0]));
host.on("paused", (ids) => pauseTools(ids as unknown as string[]));
host.on("panel", (event) => (event === "hidden" ? panel?.hidden() : panel?.shown()));

mount(() => (
  <Window id="main">
    <View>
      <Panel close={() => add("关闭")} openSettings={(page, key) => add(page ? `设置 ${page} ${key ?? ""}` : "设置")} runCommand={(id, input) => (id.startsWith("clips/") ? run(id) : add(`执行 ${id}${input ? ` ${JSON.stringify(input)}` : ""}`))} handle={(p) => (panel = p)} notify={(text, failed) => add(`${failed ? "失败" : "提示"}：${text}`)} />
      <Text testID="log">{log().join("|")}</Text>
    </View>
  </Window>
));
