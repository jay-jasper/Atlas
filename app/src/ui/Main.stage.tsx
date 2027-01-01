// 测试用的舞台：主界面和菜单栏面板，放几个假工具。
import { Tools } from "atlas-native";
import { host, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import command from "../../assets/command.svg";
import { openDoor } from "../abilities";
import { equip } from "../chains";
import { refreshMarket, setBundled } from "../market";
import { chooseTheme } from "../state";
import { attach, receive, relearn } from "../runner";
import { loadHome, setTools, type Tool } from "../tools";
import { loadThings } from "../things";
import { loadPrefs } from "../prefs";
import { loadUsage } from "../search";
import type { ThemeId } from "../theme";
import { goPage, Main, type Page } from "./Main";
import { Install } from "./Install";
import { openAsk } from "./AskWindow";
import { startDoorAsk } from "./DoorAsk";
import { MenuBar } from "./MenuBar";
import { loadLauncher } from "../launcher";
import { bindHotkeys } from "../hotkeys";

const said = signal("");
const log = (line: string) => said.set(line);
const none = () => {};
attach({ showTool: none, openCard: none, close: none, back: none, showing: () => null, setQuery: none, key: none, notify: none, guide: none, grid: none, assist: none, queue: none, ask: none, refused: none, progress: none } as unknown as Parameters<typeof attach>[0]);

const make = (id: string, title: string, hotkey?: string) => ({ id, title, icon: command.url, keywords: [], mode: "view" as const, hotkey });
const tool = (id: string, name: string, category: Tool["category"], summary: string, commands: Tool["commands"], more: Partial<Tool> = {}): Tool => ({ id, name, category, summary, commands, enabled: true, version: "1.0.0", source: "official", home: [commands[0]!.id], ...more });
const mine = [
  tool("clips", "剪贴板历史", "clipboard-text", "记下你复制过的内容，随时找回来再粘贴", [make("clips/list", "剪贴板历史", "shift+cmd+v"), make("clips/new", "清空剪贴板历史")], {
    widget: "list", background: true,
    settings: [{ id: "days", type: "select", title: "保留多久", options: [{ value: "30", title: "30 天" }], value: "30" }, { id: "sound", type: "switch", title: "复制时有声音", options: [], value: true }],
    permissions: [{ name: "clipboard.read", why: "记下你复制的内容", sensitive: true, decision: "allowed" }],
  }),
  tool("shot", "截图", "capture", "框一块，就地画，再按一个字母决定去向", [make("shot/go", "区域截图", "ctrl+alt+a")]),
  tool("timer", "计时器", "productivity", "打“25 分钟 泡面”就开始，能同时开几个", [make("timer/new", "新计时器")]),
  tool("pick", "屏幕取色", "color", "取屏幕上任意一点的颜色，取完就复制", [make("pick/go", "取色")]),
  tool("off", "翻译", "speech", "选中就翻，自己判断方向，默认不联网", [make("off/go", "翻译选中的文字")], { enabled: false }),
];
const speak = tool("speak", "朗读", "speech", "把文字念出来", [{ ...make("speak/read", "朗读"), accepts: ["text"] }]);
const others = [
  tool("record", "录屏", "recording", "录一块或整屏，能暂停，断电也留着前半段", [make("record/go", "录屏")], { size: 528_000, folder: "/r" }),
  tool("chat", "AI 对话", "ai", "用你自己的 Claude、Codex、密钥或本地模型，聊天和改文字", [make("chat/go", "对话")], { size: 310_000, folder: "/c", about: "First.\n\nSecond.", foreign: "en", permissions: [{ name: "clipboard.write", why: "复制你选的结果", sensitive: false, decision: null }] }),
  tool("sysmon", "系统监控", "monitor", "处理器、内存、网速、磁盘和风扇，一眼看清", [make("sysmon/go", "系统监控")], { size: 420_000, folder: "/s" }),
  tool("archive", "压缩包", "files", "解开、打包、不解压先看里面", [make("archive/go", "解压")], { size: 280_000, folder: "/a" }),
];
const menu = signal(false);
const installing = signal(false);
const fresh = tool("board", "看板", "ai", "谁在忙，谁在等你", [{ ...make("board/go", "回到等我的"), suggested: "ctrl+alt+a" }, { ...make("board/open", "打开看板"), suggested: "ctrl+alt+b" }], { size: 9_000_000, folder: "/b", languages: ["zh-Hans", "en", "ja"] });
void loadLauncher();
void Promise.all([loadHome(), loadThings(), loadPrefs(), loadUsage()]).then(() => {
  setTools(mine);
  setBundled([...mine, ...others]);
});
host.on("page", (id) => goPage(id as Page));
/** 换了语言。`busy` 是还有自己的程序在跑的工具；假模块的函数回答是异步的，只好在这里换。 */
host.on("relearn", ({ busy }: { busy: string[] }) => {
  (Tools as unknown as { hasProgram: (id: string) => boolean }).hasProgram = (id) => busy.includes(id);
  relearn();
});
/** 换一份市场的总表。 */
host.on("market", (tools) => {
  (Tools as unknown as { market: () => unknown }).market = () => ({ time: 1, tools });
  refreshMarket();
});
host.on("theme", (id) => chooseTheme(id as ThemeId));
host.on("empty", () => setTools([]));
host.on("bars", () => setTools(mine.map((one) => (one.id === "timer" ? { ...one, menuBar: { more: [{ id: "pomodoro", title: "番茄钟" }] } } : one))));
host.on("speak", () => setTools([...mine, speak]));
host.on("menu", () => menu.set(true));
host.on("install", () => installing.set(true));
/** 装一个后台工具：装好页自己问权限。`ask` 是它同时来要的。 */
const needy = { ...fresh, background: true, permissions: ["clipboard.read", "text.insert"].map((name) => ({ name, why: `要${name}`, sensitive: true, decision: null })) } satisfies Tool;
const candidate = signal(fresh);
host.on("needy", () => {
  // 装好以后重读的列表：授过权的要写着结果，假模块的函数回答是异步的，只好在这里换
  const decided = new Map<string, "allowed" | "denied">();
  const native = Tools as unknown as { list: () => unknown; grant: (tool: string, name: string, on: boolean) => void };
  const { grant } = native;
  native.list = () => [{ ...needy, home: undefined, commands: needy.commands.map((one) => ({ ...one, id: one.id.split("/")[1] })), permissions: needy.permissions.map((one) => ({ ...one, decision: decided.get(one.name) ?? null })) }];
  native.grant = (tool, name, on) => {
    decided.set(name, on ? "allowed" : "denied");
    grant(tool, name, on);
  };
  candidate.set(needy);
  installing.set(true);
});
host.on("askerIn", () => setTools([...mine, { ...fresh, permissions: [{ name: "ai.ask", why: "写总结", sensitive: true, decision: null }] }]));
host.on("needyIn", () => setTools([...mine, needy]));
host.on("ask", (permission) => { receive({ tool: "board", name: "ask", data: { permission } } as unknown as Parameters<typeof receive>[0]); openAsk(); });
/** 能给 AI 用的工具，和让 AI 连的门。 */
const useful = {
  ...fresh, id: "todo", name: "待办", source: "github" as const, commands: [make("todo/open", "待办")], home: undefined,
  abilities: [
    { id: "list", title: "看待办", name: "todo_list", describe: "List the to-dos.", effect: "read" as const, private: true, input: [], output: { items: "list" } },
    { id: "add", title: "加一件待办", name: "todo_add", describe: "Add one.", effect: "add" as const, private: false, input: [{ id: "title", title: "要做的事", type: "text" as const, describe: "", optional: false, options: [] }], output: { id: "text" } },
  ],
};
host.on("door", () => {
  setTools([...mine, useful]);
  equip({ command: () => true, settled: async () => {}, say: log, ability: async (key, input) => { log(`做 ${key} ${JSON.stringify(input)}`); return {}; } });
  startDoorAsk();
  void openDoor();
});
host.on("suggest", () => setTools([...mine, fresh]));
host.on("tool", (event) => receive(event as unknown as Parameters<typeof receive>[0]));

mount(() => {
  bindHotkeys(() => {});
  return (
  <Window id="main">
    <If when={installing()}><View style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, zIndex: 9 }}><Install tools={[candidate()]} done={() => { installing.set(false); log("装完"); }} /></View></If>
    <If when={menu()} else={<Main run={(id) => log(`执行 ${id}`)} search={() => log("搜索")} welcome={() => log("教程")} />}>
      <MenuBar search={() => log("搜索")} run={(id) => log(`执行 ${id}`)} main={(page, id) => log(`主界面 ${page}${id ? ` ${id}` : ""}`)} quit={() => log("退出")} close={() => log("关闭")} />
    </If>
    <Text testID="log" style={{ position: "absolute", opacity: 0 }}>{said()}</Text>
  </Window>
  );
});
