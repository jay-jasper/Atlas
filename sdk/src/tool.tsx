// 工具的入口：Atlas 叫它执行哪条命令，它就执行或者显示哪个界面。
import { effect, host, keymap, mount, type JSX, type Signal, signal, untracked, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { frame } from "./frame";
import { AtlasError, call, colors, loadSettings, look, post, say } from "./host";
import { openSettings, setOpener, SettingsPage } from "./Settings";

/** 一件能做的事。第一件是按回车做的。 */
export interface Action {
  title: string;
  /** 例如 `shift+enter`。Atlas 自己用的键不能占。 */
  shortcut?: string;
  run: () => unknown;
}

/** 打开自己的一条命令。只在用户刚运行过命令、或刚打了缩写以后能用。 */
export const openCommand = (command: string, input: Input = {}) => post("ui.open", { command, input });

/** 从别的工具转交来的内容。 */
export interface Input {
  text?: string;
  /** 要处理的文件在哪。 */
  files?: string[];
  /** 自己用 `openCommand` 打开时带的。 */
  id?: string;
  /** 用户在搜索框右边填的，按清单里 `arguments` 的编号；没填的没有。 */
  args?: Record<string, string>;
}

/** 界面要 Atlas 画的部分。 */
export interface Chrome {
  /** 要不要 Atlas 的搜索框；没写就按清单。里层的表单写 `false`，焦点就到工具里。 */
  search?: boolean;
  /** 没有搜索框时的标题。 */
  title?: string;
  /** 搜索框里没字时写什么。 */
  placeholder?: string;
  /** 底部左边写什么。 */
  status?: string;
  actions?: Action[];
  /** 选中的文字。写了它，`⌘K` 里就有别的工具能拿它做的事，例如"存成文字片段"。 */
  text?: string;
  /** 有没保存的内容：收起面板后一直留着。 */
  unsaved?: boolean;
}

export interface Command {
  /** 在面板里显示的界面。 */
  view?: (input: Input) => JSX.Element;
  /** 只执行。 */
  run?: (input: Input) => unknown;
  /** 打开自己的大窗口，清单里 `mode` 写 `window`。已经开着就拿到最前面；带了内容才重新打开。 */
  window?: DeskWindow;
}
export interface DeskWindow {
  title: () => string;
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  view: (input: Input) => JSX.Element;
}

const desks = new Map<string, { ref: WindowRef; input: Signal<{ input: Input; n: number }> }>();
function openDesk(id: string, desk: DeskWindow, input: Input): void {
  const open = desks.get(id);
  if (open) {
    if (Object.keys(input).length) open.input.update(({ n }) => ({ input, n: n + 1 }));
    return open.ref.focus();
  }
  const given = signal({ input, n: 0 });
  const ref = Window.open(
    () => {
      try {
        keymap.bind("mod+w", () => ref.close(), { when: "always", scope: "window" });
      } catch (error) {
        console.warn(String(error)); // 系统自己会处理
      }
      return <Each of={[given()]} key={(g) => g.n}>{(g) => desk.view(g().input)}</Each>;
    },
    {
      id: `desk-${id}`, title: desk.title(), defaultSize: { width: desk.width ?? 980, height: desk.height ?? 660 }, minSize: { width: desk.minWidth ?? 720, height: desk.minHeight ?? 460 },
      restoreBounds: true, defaultPosition: "center", titleBar: { style: "hidden", height: 52, controlsOffset: { x: 19, y: 19 } }, backdrop: "sidebar",
    },
  );
  desks.set(id, { ref, input: given });
  post("ui.window", { open: true });
  ref.on("close", () => {
    desks.delete(id);
    post("ui.window", { open: desks.size > 0 });
  });
  ref.focus();
}

let known: Record<string, Command> = {};
/**
 * 打开自己的一个大窗口。用户点了工具自己的小窗（例如一直开着的桌面小条）时用它：
 * 那时 Atlas 不知道用户刚用过这个工具，`openCommand` 会被挡下。只在用户点了以后用，不要自己弹出来。
 */
export const openWindow = (command: string, input: Input = {}) => {
  const desk = known[command]?.window;
  if (desk) openDesk(command, desk, input);
};

const query = signal("");
/** 用户在 Atlas 输入框里打的字。 */
export const searchText = () => query();
/** 换掉输入框里的字。 */
export const setSearchText = (text: string) => post("ui.set", { query: text });

const shown = signal<Chrome>({});
/** 告诉 Atlas 标题、底部和 `⌘K` 里写什么。 */
export function setChrome(next: Chrome): void {
  shown.set(next);
  post("ui.set", {
    search: next.search ?? null, title: next.title, placeholder: next.placeholder, status: next.status, unsaved: next.unsaved ?? false, text: next.text ?? "",
    actions: (next.actions ?? []).map(({ title, shortcut }) => ({ title, shortcut })),
  });
}

type KeyHandler = (key: string) => void;
let onKey: KeyHandler | undefined;
/** 内容还没读好时按的键，读好了再补上。 */
let early: string[] = [];
/** 列表用它收 Atlas 转来的方向键。同一时间只有一个。 */
export function handleKeys(handler: KeyHandler | undefined): void {
  onKey = handler;
  if (handler) for (const key of early.splice(0)) handler(key);
}

let onBack: (() => boolean) | undefined;
/** 里面还有一层时，返回键先问这里；处理了就返回 `true`。 */
export const handleBack = (handler: (() => boolean) | undefined) => {
  onBack = handler;
  post("ui.set", { inner: handler !== undefined });
};

let onLeaving: (() => unknown) | undefined;
/** 用户停用、删除这个工具以前做的事：把改过的系统设置还原。清单里要写 `"leave": true`，最多等一分钟。 */
export const beforeLeaving = (restore: () => unknown) => {
  onLeaving = restore;
};

/** 名字里没有点的几项权限。 */
const PLAIN = ["program", "notifications", "overlay", "camera", "microphone"];
/** 做一件事；出错写进日志，也告诉用户。 */
export async function perform(run: () => unknown): Promise<void> {
  try {
    await run();
  } catch (error) {
    console.error(error);
    // 用户没给的权限，Atlas 自己会说明；别的“不让”要在这里说
    if (error instanceof AtlasError && error.code === "denied" && (/[.:]/.test(error.detail) || PLAIN.includes(error.detail))) return;
    post("ui.toast", { text: error instanceof Error ? error.message : String(error), failed: true });
  }
}

/**
 * 登记全部命令。每个工具只调用一次。
 * `custom` 执行用户自己做的命令，见 `commands.save`；有 `arguments` 的，填的在 `input.args` 里。
 * `start` 在读到设置以后执行一次，后台工具在这里开始工作；里面可以用 `effect` 跟着设置变。
 * `own` 打开工具自己做的设置界面，例如 `() => openWindow("library", { id: "settings" })`；没写就用 `SettingsPage`。
 */
export function tool(commands: Record<string, Command>, start?: () => void, custom?: (id: string, input: Input) => unknown, own?: () => unknown): void {
  known = commands;
  setOpener(own ?? (() => openDesk("settings", { title: () => say("设置", "Settings"), width: 580, height: 640, minWidth: 480, minHeight: 420, view: () => <SettingsPage /> }, {})));
  const loaded = signal(false);
  const settings = loadSettings().catch((error: unknown) => console.warn(String(error))).then(() => loaded.set(true));
  const showing = signal<{ id: string; input: Input; n: number } | null>(null);
  let n = 0;

  host.on("run", async (event) => {
    await settings;
    const { command, input } = event as { command: string; input: Input | null };
    const found = commands[command];
    if (!found) return void perform(() => custom?.(command, input ?? {}));
    if (found.window) return void perform(() => openDesk(command, found.window!, input ?? {}));
    if (!found.view) return void perform(() => found.run?.(input ?? {}));
    query.set((input as { query?: string } | null)?.query ?? "");
    onKey = undefined;
    early = [];
    onBack = undefined;
    showing.set({ id: command, input: input ?? {}, n: ++n });
  });
  host.on("configure", async () => {
    await settings;
    await perform(openSettings);
  });
  host.on("query", (event) => query.set((event as { text: string }).text));
  host.on("key", (event) => {
    const { key } = event as { key: string };
    if (onKey) onKey(key);
    else early.push(key);
  });
  host.on("act", (event) => {
    const action = shown().actions?.find((a) => a.title === (event as { title: string }).title);
    if (action) void perform(action.run);
  });
  host.on("back", () => {
    if (!onBack?.()) post("ui.close", { back: true });
  });
  host.on("ping", () => post("tool.alive"));
  host.on("leave", async () => {
    await settings;
    await perform(() => onLeaving?.());
    post("tool.left");
  });

  mount(() => {
    effect(() => {
      if (loaded()) untracked(() => start?.());
    });
    void call("tool.ready");
    // 焦点在工具里时，这几个键仍归 Atlas
    for (const key of ["escape", "mod+k", "mod+,"]) {
      keymap.bind(key, () => post("ui.key", { key }), { when: "always", scope: "app" });
    }
    // 焦点在工具里时，动作的快捷键由这里收；`⌘回车` 做第一件
    effect(() => {
      const { actions = [], search } = shown();
      for (const { shortcut, run } of actions) {
        if (!shortcut) continue;
        try {
          keymap.bind(shortcut, () => void perform(run), { when: "always", scope: "app" });
        } catch (error) {
          console.warn(String(error)); // 系统留着用的键，例如 ⌘M。动作在菜单里照样能点
        }
      }
      const first = actions[0];
      if (search === false && first) keymap.bind("mod+enter", () => void perform(first.run), { when: "always", scope: "app" });
    });
    return (
      <View class={look().font} style={{ flex: 1, paddingTop: frame()?.top ?? 0 }}>
        <Each of={showing() ? [showing()!] : []} key={(s) => s.n}>
          {(s) => commands[s().id]!.view!(s().input)}
        </Each>
      </View>
    );
  });
}

/** 工具自己的普通窗口。 */
export { Window };
export { colors };
