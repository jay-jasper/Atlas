// 这台电脑：系统、电池、接口、保持唤醒、谁在用摄像头，和改 Hosts、代理。
import { call, errorOf, sentence } from "./host";
import { job, listen } from "./job";
import { batteryHealth, devices, kinds, stats } from "./stats";

export interface About {
  os: "macos" | "windows";
  /** 例如 `27.3`、`10.0.26100`。 */
  version: string;
  arch: string;
}
export interface Battery {
  percent: number;
  plugged: boolean;
  charging: boolean;
  /** 还能用几分钟；系统还没算好时没有。 */
  minutesLeft?: number;
  minutesToFull?: number;
}
export interface Connected {
  /** `inside` 是笔记本自己的屏幕。读不到就没有这一项。 */
  displays?: { id: string; name: string; inside: boolean }[];
  /** 网络的指纹：看不出是哪、叫什么，只够认出“还是那一个”。没连网就没有。 */
  network?: string;
  speakers: string[];
}
export interface Port {
  type: "MagSafe" | "USB-C" | (string & {});
  number: number;
  /** 插着东西。 */
  on: boolean;
  /** 里面可能有水。 */
  wet: boolean;
  /** 现在最多给电脑供几瓦，和充电器最多能给几瓦。 */
  charger?: { watts: number; most: number };
  link?: { kind: "thunderbolt" | "usb3" | "usb2"; speed?: string };
  /** 接着的显示器叫什么，可能是空的。 */
  display?: string;
  /** 线自己报的上限。 */
  cable?: { mbps: number; watts: number };
  /** 有线，但它不说自己的上限。 */
  silentCable?: boolean;
}
export interface Sensor {
  kind: "microphone" | "camera" | "screen" | "location";
  id: string;
  name: string;
}
export interface ProxyPart {
  on: boolean;
  host: string;
  port: number;
}
export interface Proxy {
  /** 改的是哪个网络，例如 `Wi-Fi`。 */
  service: string;
  http: ProxyPart;
  https: ProxyPart;
  socks: ProxyPart;
  pac: { on: boolean; url: string };
  skip: string[];
}
export interface Stage {
  done: ("icons" | "iconsAlready" | "focus")[];
  failed: ("icons" | "focus" | "focusSetup")[];
  /** 还原，返回没还原成的。 */
  restore: () => Promise<("icons" | "focus")[]>;
}
export interface Hosts {
  /** 去掉工具写的那一段，剩下的原文。 */
  base: string;
  all: string;
  /** 备份的名字，新的在前。 */
  backups: string[];
}
/** 一块能推出的磁盘。 */
export interface Volume {
  /** 挂在哪，给 `eject`。 */
  path: string;
  name: string;
  size: number;
  free: number;
  /** 能直接给 `Image`。 */
  icon: string;
  /** 同一块盘上的别的分区，推一个就一起推了。 */
  with: string[];
}
/** 推不出来的一块。 */
export interface StuckVolume {
  name: string;
  /** 系统说的原因；`late` 是等了一分钟还没出来。 */
  why: string;
  late?: true;
  /** 谁占着。有 `app` 的能用 `apps.quit` 请它退出；系统和别的用户的程序看不到。 */
  by: { name: string; app?: { pid: number; id: string } }[];
}
export interface Switch {
  /** `dark`、`mic`、`sound`、`wifi`、`bluetooth`、`night`、`truetone`、`desktop`、`hidden`、`extensions`、`dock`、`stage`。 */
  id: string;
  /** 按工具的语言写的。 */
  name: string;
  on: boolean;
}
/** 系统设置里的一页。 */
export interface SettingsPageInfo {
  id: string;
  name: string;
  /** 英文名字，用来找。 */
  en: string;
  icon: string;
  /** 里面的小项。`words` 是系统自己给它配的关键词。 */
  items: { anchor: string; title: string; words: string }[];
}

export const system = {
  /** 哪个系统、哪一版、哪种处理器。 */
  about: () => call<About>("system.about"),
  /** 打开系统设置里的一页，让用户给 Atlas 权限：`disk` 是“完全磁盘访问权限”；`calendar`、`reminders` 是那两页；`shortcut` 是在“快捷指令”里新建一个。只有用户刚用过这个工具才行。 */
  guide: (what: "disk" | "calendar" | "reminders" | "shortcut") => call<boolean>("system.guide", { what }),
  /**
   * 演示时藏起桌面图标、打开勿扰。先记下来再改，只还原改过的：工具停了、能力程序崩了、断电了，Atlas 都会还原。
   * 用户本来就藏着图标是 `iconsAlready`；没设好快捷指令是 `focusSetup`，见 `stageReady`。Windows 不让程序开关勿扰，总是 `focusSetup`。要 `system.stage`。
   */
  async stage(what: { icons?: boolean; focus?: boolean }, onEnd?: (why: string) => void): Promise<Stage> {
    let on = false;
    type Changed = Pick<Stage, "done" | "failed">;
    let stop: (() => void) | undefined;
    const changed = await new Promise<Changed>((done, bad) => {
      // 能力程序重开以后会再说一遍，只听第一次
      listen<Changed>("system.stage", what, (said) => { on = true; done(said); }, (why) => (on ? onEnd?.(why) : bad(errorOf(why)))).then((made) => { stop = made; }, bad);
    });
    return { ...changed, restore: () => call<("icons" | "focus")[]>("system.unstage").finally(() => stop?.()) };
  },
  /** 开、关勿扰的两个快捷指令建好没有：名字是“Atlas 勿扰开”“Atlas 勿扰关”，或者 “Atlas Focus On”“Atlas Focus Off”。Windows 上都是 `false`。 */
  stageReady: () => call<{ on: boolean; off: boolean }>("system.stageReady"),
  /** 接着哪些显示器、连着哪个网络、有哪些出声音的设备。要 `system.read`。 */
  connected: () => call<Connected>("system.connected"),
  /** 上面几样有变化就说一次全部，一开始先说一次。 */
  onConnected: (heard: (now: Connected) => void, onEnd?: (why: string) => void) => listen("system.onConnected", {}, heard, onEnd),
  /** 用户回来了：睡醒或者解锁，锁着的等解锁，连着来的只说一次。 */
  onWake: (heard: () => void, onEnd?: (why: string) => void) => listen("system.onWake", {}, heard, onEnd),
  /** 每块屏幕的墙纸在哪。动态的、每天换的，换掉就回不去，所以是 `null`；Windows 上的幻灯片、聚焦、纯色也是。要 `system.switches`，下面一个也是。 */
  wallpaper: () => call<string[] | null>("system.wallpaper"),
  /** 换墙纸。屏幕比图多时，多出来的用第一张。 */
  setWallpaper: (paths: string[]) => call("system.setWallpaper", { paths }),
  /** 多少秒没碰键盘和鼠标。 */
  idle: () => call<number>("system.idle"),
  /** 现在不该打断：在开会或录音、在看视频或演示、在全屏。都不是就是 `null`。Windows 上“在看视频”是推断的：最前面的应用在出声音，又有程序不让屏幕变黑。 */
  busy: () => call<"call" | "watching" | "fullScreen" | null>("system.busy"),
  /** 开着专注模式没有。看不到是 `null`：Mac 上要给 Atlas“完全磁盘访问权限”，Windows 要 11。 */
  focus: () => call<boolean | null>("system.focus"),
  /** 没有电池是 `null`。 */
  battery: () => call<Battery | null>("system.battery"),
  /** 电量、插拔电源有变化就说，一开始先说一次。返回停下用的。 */
  onBattery: (heard: (now: Battery | null) => void) => listen("system.onBattery", {}, heard),
  /** 别睡，返回放开用的。工具停了会自动放开。`onEnd` 是没办法接着保持了。 */
  awake(options: { screen?: boolean } = {}, onEnd?: (why: string) => void): Promise<() => void> {
    let on = false;
    return new Promise((done, bad) => {
      let stop: (() => void) | undefined;
      const ready = () => { if (stop && on) done(stop); };
      const ended = (why: string) => (on ? onEnd?.(why) : bad(new Error(sentence("failed", "awake"))));
      listen<true>("system.awake", options, () => { on = true; ready(); }, ended).then((made) => { stop = made; ready(); }, bad);
    });
  },
  /** 插拔时说一次全部接口。Windows 上没有。 */
  onPorts: (heard: (all: Port[]) => void, onEnd?: (why: string) => void) => listen("system.onPorts", {}, heard, onEnd),
  /** 谁在用麦克风、摄像头、录屏、定位；变了就说一次全部，Windows 上一开始也先说一次。Windows 上录屏看不全，用老办法录的看不到。 */
  onSensors: (heard: (all: Sensor[]) => void, onEnd?: (why: string) => void) => listen("system.onSensors", {}, heard, onEnd),
  /** 都要 `system.power`。后三样只有用户刚用过这个工具才行；没保存的内容由各个应用自己问。 */
  power: {
    lock: () => call("system.lock"),
    sleep: () => call("system.sleep"),
    displayOff: () => call("system.displayOff"),
    screenSaver: () => call("system.screenSaver"),
    logOut: () => call("system.logOut"),
    restart: () => call("system.restart"),
    shutDown: () => call("system.shutDown"),
  },
  /** 能推出的磁盘，不算启动盘。要 `system.disks`，下面两个也是。 */
  volumes: () => call<Volume[]>("system.volumes"),
  /** 接上、推出、改名时说一次全部，一开始先说一次。 */
  onVolumes: (heard: (all: Volume[]) => void, onEnd?: (why: string) => void) => listen("system.onVolumes", {}, heard, onEnd),
  /** 推出这几块，不写就是全部。一块推不出来不影响别的。 */
  eject: (paths?: string[]) => job<{ done: string[]; failed: StuckVolume[] }>("system.eject", { paths }),
  /** 系统的开关和真实的状态，这台电脑上没有的不列；两边有的不一样。要 `system.switches`。 */
  switches: () => call<Switch[]>("system.switches"),
  /** 不写 `on` 就换成相反的。返回改完以后真实的状态。 */
  setSwitch: (id: string, on?: boolean) => call<{ name: string; on: boolean }>("system.setSwitch", { id, on }),
  /** 系统设置有哪些页、哪些小项，按工具的语言。 */
  pages: () => call<SettingsPageInfo[]>("system.pages"),
  /** 打开系统设置的一页，`anchor` 是里面的哪一项。只有用户刚用过这个工具才行。 */
  openPage: (id: string, anchor?: string) => call<true>("system.openPage", { id, anchor }),
  /** 废纸篓里有几项。要 `system.trash`；Mac 上第一次系统会问用户准不准控制访达。 */
  trashCount: () => call<number>("system.trashCount"),
  /** 永久删掉废纸篓里的全部，先问用户。只有用户刚用过这个工具才行。 */
  emptyTrash: () => call("system.emptyTrash"),
  // 处理器、内存、网速、谁最忙，和蓝牙设备的电量，写法见 `stats.ts`
  stats, kinds, batteryHealth, devices,
  /** 系统现在用的代理。Windows 上管的是全部网络，VPN 和拨号自己的不动；`skip` 会换成星号写法。 */
  proxy: () => call<Proxy>("system.proxy"),
  /** 换成这样；空的 `{}` 是全部关掉。公司管着的电脑会要管理员密码。 */
  setProxy: (to: { host?: string; http?: number; socks?: number; pac?: string; skip?: string[] }) => call<Proxy>("system.setProxy", to),
  /** Hosts 现在的内容，和有哪些备份。 */
  hosts: () => call<Hosts>("system.hosts"),
  /** 只换工具自己那一段，先备份，再请系统要密码。`base` 不写就保留原文。 */
  setHosts: (plans: { name: string; text: string }[], base?: string) => call<true>("system.setHosts", { plans, base }),
  /** 换回这一份备份，`name` 是 `hosts` 给的。 */
  restoreHosts: (name: string) => call<true>("system.restoreHosts", { name }),
};
