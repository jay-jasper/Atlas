// 开着的应用，和正在运行的程序。
import { call, errorOf } from "./host";
import { type Job, job, listen } from "./job";
import { quit as quitProgram, slow } from "./stats";

export interface RunningApp {
  pid: number;
  /** 系统给应用的编号，例如 `com.apple.Safari`；Windows 上是小写的程序名 `outlook.exe`，商店应用带 `!`。 */
  id: string;
  name: string;
  path: string;
  hidden: boolean;
  front: boolean;
  /** 要了图标才有，能直接给 `Image`。 */
  icon?: string;
}
/** 自己装的一个应用，不算系统自带的。 */
export interface InstalledApp {
  path: string;
  id: string;
  name: string;
  /** 用来找的：名字、全拼、首字母，小写。 */
  find: string;
  version: string;
  running: boolean;
  /** 上次用是什么时候，1970 年以来的毫秒；系统没记就没有。 */
  used?: number;
  /** 从哪装的。别的都是自己下载的。 */
  by?: "store" | "brew";
}
export interface AppInfo extends Omit<InstalledApp, "find" | "running"> {
  /** 构建号，例如 `1234`。 */
  build: string;
  /** 签名的开发者编号。只是读出来，签名对不对用 `verify`。 */
  team?: string;
}
/** 签名完整，而且 macOS 认可（公证过）。 */
export interface Signer {
  id: string;
  team: string;
  /** 开发者的名字。 */
  by: string;
}
export type Inner = "extension" | "login" | "helper" | "background";
/** 应用自己（`what` 是 `app`），或者它留下的一项。 */
export interface Leftover {
  /** 文件在哪。Windows 上也可能是注册表项 `HKCU\…`、`HKLM\…`：不是文件，不能给 `files` 里的函数。 */
  path: string;
  what: "app" | "data" | "cache" | "logs" | "settings" | "scripts" | "web" | "window" | "login" | "helper";
  /** 一定是它的、多半是它的、还有别的应用在用。 */
  sort: "own" | "maybe" | "shared";
  /** 凭什么说是它的。`by` 是还在用它的另一个应用，`inner` 是对上的是它里面的什么。 */
  proof:
    | { kind: "app" | "id" | "idIn" | "name" | "starts" | "signature" | "list" | "copy" }
    | { kind: "group" | "listShared"; by: string }
    | { kind: "inner"; inner: Inner }
    | { kind: "sameInner"; by: string; inner: Inner };
  /** 能不能放心替用户勾上。 */
  sure: boolean;
  /** 里面可能有用户自己的东西。 */
  dear?: "games" | "machines" | "models" | "browser";
  /** 没权限看里面的没有。 */
  size?: number;
  /** 移走要管理员密码。Windows 上，应用自己由卸载程序去要；别的不提权，动不了。 */
  admin: boolean;
}
export interface Leftovers {
  items: Leftover[];
  /** 有没有用上 Homebrew 的公开清单。Windows 上没有，一直是 `false`。 */
  list: boolean;
  /** 有 `token` 就是 Homebrew 装的，应用要让它自己卸；只有 `why` 是查不清，也不替用户卸。`command` 给用户自己到终端里运行。 */
  brew?: { token: string; why?: undefined; command: string } | { token?: undefined; why: "room" | "many" | "sameName" | "unreadable"; command: string };
}
/** 移走时一项一项说。`asking` 是系统正在问管理员密码；`why` 和 `AtlasError` 的写法一样，用 `why()` 写成话。 */
export type Removing = { moved: string } | { failed: string; why: string } | { asking: true };
/** 卸过的一次，废纸篓里还有东西的才在。Windows 上只有应用留下的，没有应用自己；注册表项算导出的那一份。 */
export interface Removed {
  id: string;
  name: string;
  icon: string;
  at: number;
  all: number;
  left: number;
  size: number;
  /** 有的当时没量到大小。 */
  unknown: boolean;
}
export interface AppUpdate {
  path: string;
  id: string;
  name: string;
  version: string;
  /** `unlike` 是编号方式不同，比不出来；`none` 没有地方可查；`failed` 没问成。 */
  state: "newer" | "same" | "unlike" | "none" | "failed";
  found?: string;
  /** 从哪查到的：App Store、应用自己的更新单、GitHub、它自己的网站、Homebrew 的清单，Windows 上是 `winget`。 */
  from?: "store" | "feed" | "github" | "site" | "homebrew" | "winget";
  /** 去哪更新：打开网址、打开应用让它自己更新、或者一条给用户的命令。 */
  go?: { open?: string; launch?: string; copy?: string };
  /** 签名的开发者编号。和上次看时不一样，值得提醒。 */
  team?: string;
}
/** 接着的一个安装包里有什么。 */
export interface ImageInside {
  /** 挂在哪。 */
  place: string;
  /** 安装包文件。 */
  image: string;
  /** 里面的应用，给 `install`。 */
  apps: string[];
  /** 旁边有“应用程序”的替身：最常见的那种，拖过去就装好。 */
  link: boolean;
  /** 用户自己打开着的。 */
  already: boolean;
  /** 访达里看不到，是别的程序自己在用。 */
  hidden: boolean;
}
export interface DiskImage extends ImageInside {
  /** 不用了。用户自己打开的不推出，要推用 `eject`。工具停了会自动做。 */
  close: () => void;
}
export interface InstalledNow {
  path: string;
  id: string;
  name: string;
  version: string;
  by: string;
  /** 换掉的是哪个版本；头一次装是空的。 */
  old: string;
}
export interface Listening {
  pid: number;
  /** 什么时候启动的。编号会给别的程序重用，结束时要一起给。 */
  started: string;
  user: string;
  /** 是现在这个用户的。 */
  mine: boolean;
  ports: number[];
  /** 局域网里别的机器也能连。 */
  everyone: boolean;
  name: string;
  command: string;
  folder: string;
  app: string;
  icon: string;
}

export interface Process {
  pid: number;
  parent: number;
  name: string;
  /** 程序在哪。 */
  path: string;
  /** 和 `processes.end` 要的一样。 */
  started: string;
  /** 什么时候启动的，毫秒。 */
  at: number;
  /** 在哪个终端里，例如 `/dev/ttys003`；后台的是 `null`。 */
  tty: string | null;
  folder?: string;
}
/** 终端里的一个程序。后三样是 tmux、WezTerm、kitty 自己的联系地址（`TMUX`、`WEZTERM_UNIX_SOCKET`、`KITTY_LISTEN_ON`），知道就写。 */
export interface TerminalPlace { pid: number; tmux?: string; wezterm?: string; kitty?: string }

/** 请它退出，最多等五秒，返回退了没有。没保存的由应用自己问。Windows 上窗口都关了就算退了。 */
function quit(id: string, options?: { force?: boolean }): Promise<boolean>;
/** 一次请几个，认准 `running` 给的那一个（进程号会给别的程序重用）。返回还没退的。 */
function quit(some: Pick<RunningApp, "pid" | "id">[], options?: { force?: boolean }): Promise<RunningApp[]>;
function quit(what: string | Pick<RunningApp, "pid" | "id">[], options: { force?: boolean } = {}): Promise<boolean | RunningApp[]> {
  return call("apps.quit", typeof what === "string" ? { id: what, ...options } : { apps: what.map(({ pid, id }) => ({ pid, id })), ...options });
}

export const apps = {
  /** 用户是不是正看着它：`tab` 是，`app` 是只知道那个终端在最前，空的是没在看。不弹窗。要 `apps.terminal`。 */
  inTerminal: (place: TerminalPlace) => call<"tab" | "app" | "">("apps.inTerminal", place),
  /** 切到它在的标签页。`tab` 是 `false` 时只打开了应用，分不清是哪个标签。Mac 第一次会问用户准不准控制那个终端。要 `apps.terminal`。 */
  focusTerminal: (place: TerminalPlace) => call<{ tab: boolean; app: string }>("apps.focusTerminal", place),
  /** 有窗口的应用。`icons` 是图标边长，`all` 连只在菜单栏里的也算（Windows 上没有这种），`mayQuit` 只要能请它退出的（不算访达和 Atlas），按名字排。 */
  running: (options: { icons?: number; all?: boolean; mayQuit?: boolean } = {}) => call<RunningApp[]>("apps.running", options),
  /** 换了最前面的、开了、退了。一开始先说一次最前面的是谁。 */
  onChange: (heard: (what: { what: "front" | "opened" | "quit"; app: RunningApp }) => void) => listen("apps.onChange", {}, heard),
  /** 打开，已经开着的切到最前。给编号，或者应用的位置。`quiet` 是在后面打开，不抢用户正在用的窗口，只收编号。 */
  open: (id: string, options: { quiet?: boolean } = {}) => call<boolean>("apps.open", { id, ...options }),
  /** 给用户挑应用用的：装了的全部，连系统自带的，正在运行的排前面。 */
  all: () => call<{ id: string; name: string; icon: string }[]>("apps.all"),
  /** 自己装了哪些，马上就回来。大小和图标慢，用 `details`。Windows 上的 `path` 不一定是文件，只能再交给这里的函数。 */
  installed: () => call<InstalledApp[]>("apps.installed"),
  /** 一个个量大小、画图标（`icon` 是边长），好一批说一批。 */
  details: (paths: string[], options: { icon?: number; size?: boolean }, heard: (some: { path: string; size?: number; icon?: string }[]) => void): Job<void> => job("apps.details", { paths, ...options }, { onSay: (some) => heard(some as { path: string }[]) }),
  /** 一个应用的编号、版本、谁签的名。 */
  info: (path: string) => call<AppInfo>("apps.info", { path }),
  /** 有没有新版本，一批一批说；先说一共问几个、有没有装 Homebrew。只问，不装。要 `apps.updates`。Windows 上问 `winget`，没装抛 `unsupported: winget`；对不上哪个应用的，`path` 写成 `winget:编号`。 */
  updates: (heard: { start?: (what: { count: number; brew: boolean }) => void; found: (some: AppUpdate[]) => void }): Job<void> =>
    job("apps.updates", {}, { onSay: (what) => (Array.isArray(what) ? heard.found(what as AppUpdate[]) : heard.start?.(what as { count: number; brew: boolean })) }),

  /** 它和它留下的东西，每一项写明凭什么。`list` 是先下载 Homebrew 的公开清单，认得更准，只有 Mac 有。Windows 上还找注册表项。要 `apps.remove`，下面两个也是。 */
  leftovers: (app: string, options: { list?: boolean } = {}): Job<Leftovers> => job("apps.leftovers", { app, ...options }),
  /**
   * 移到废纸篓，开着就先请它退出；`paths` 只能是 `leftovers` 找出来的，只写应用自己不用先找。返回应用是不是没了。
   * Windows 上，应用自己由它自带的卸载程序卸，等用户点完，放不回去；没卸掉的话别的都不动。
   * 它留下的文件进回收站，注册表项先导出一份再删，这些能放回去。装它的文件夹和快捷方式要和应用一起写；要管理员的动不了。
   */
  remove: (app: string, paths: string[], heard?: (what: Removing) => void): Job<boolean> => job("apps.remove", { app, paths }, { onSay: (what) => heard?.(what as Removing) }),
  /** 放回原来的地方：放回几项、几项不在废纸篓里了、几项原处有了新的、几项没动成。Windows 上只放回应用留下的，应用要重新装。 */
  putBack: (id: string) => job<{ back: number; lost: number; taken: number; stuck: number }>("apps.putBack", { id }),
  /** 这个工具卸过、还能放回东西的，新的在前。要 `apps.read`。 */
  removed: () => call<Removed[]>("apps.removed"),

  /** 签名和公证都对就给出是谁做的，不对就抛错，写明为什么。从这里到 `install` 都只有 Mac。 */
  verify: (path: string): Job<Signer> => job("apps.verify", { path }),
  /** 打开一个 `.dmg`，不弹窗；已经接着的，给它挂在哪也行。要 `apps.install`，下面两个也是。 */
  mount: (path: string): Promise<DiskImage> =>
    new Promise((done, bad) => {
      let on = false;
      let close = () => {};
      let gone = false;
      listen<Omit<DiskImage, "close">>("apps.mount", { path }, (what) => {
        if (on) return;
        on = true;
        done({ ...what, close: () => { gone = true; close(); } });
      }, (why) => bad(errorOf(why))).then((stop) => { close = stop; if (gone) stop(); }, bad);
    }),
  /** 用户打开了一个安装包就说一次，以前打开的不说。平时不占什么。 */
  onImage: (heard: (image: ImageInside) => void, onEnd?: (why: string) => void) => listen("apps.onImage", {}, heard, onEnd),
  /** 推出安装包，`trash` 是顺便把文件移到废纸篓。返回推出了没有。 */
  eject: (place: string, options: { trash?: boolean } = {}) => call<boolean>("apps.eject", { place, ...options }),
  /** 把一个应用放进“应用程序”；装着旧版的换成新的，旧的进废纸篓。Atlas 先验签名和公证，开发者要和旧的是同一个，不对就不装。 */
  install: (from: string): Job<InstalledNow> => job("apps.install", { from }),
  quit,
  /** 除了最前面的，都藏起来，Windows 上是最小化。要 `apps.control`。 */
  hideOthers: () => call("apps.hideOthers"),
  /** 藏起这个应用，写编号；Windows 上是最小化。没开着是 `false`。要 `apps.control`。 */
  hide: (id: string) => call<boolean>("apps.hide", { id }),
};
export const processes = {
  /**
   * 正在运行的程序和谁开了谁。命令行里可能有密钥，所以不给。
   * `near` 是只要这几个、它们上面的每一级和直接开的那些；`named` 是名字里有这个词的；都不写是全部，有好几百个。
   * `folders` 连在哪个文件夹里运行也要。
   */
  list: (options: { near?: number[]; named?: string[]; folders?: boolean } = {}) => call<Process[]>("processes.list", options),
  /** 谁在监听端口。 */
  ports: () => call<Listening[]>("processes.ports"),
  /** 先客气地说，最多等三秒；还在就是 `false`，可以再用 `force`。 */
  end: (one: { pid: number; started: string }, force = false) => call<boolean>("processes.end", { pid: one.pid, started: one.started, force }),
  /** 请它退出，最多等三秒，还在就是 `false`。写了 `app` 是退整个应用，和按 ⌘Q 一样。系统和 Atlas 的不给动。 */
  quit: quitProgram,
  // 让它慢点，写法见 `stats.ts`
  slow,
};
/** 一个端口通不通，最多等 `seconds` 秒。 */
export const probe = (host: string, port: number, seconds = 3) => call<boolean>("net.probe", { host, port, seconds });
