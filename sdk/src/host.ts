// 和 Atlas 说话。工具里不直接用 `host`，用这里带类型的函数。
import { effect, host, signal } from "nsh";
import { availableLocales, setLocale, t as translate } from "nsh/i18n";
import { words } from "./words";

/** Atlas 现在的样子，换主题和语言时会变。 */
export interface Look {
  chinese: boolean;
  /** 现在用哪种语言，是清单 `name` 里写的那几种之一，例如 `ja`。 */
  language: string;
  dark: boolean;
  /** `land` 是卡片的底，`fill` 是盖在玻璃上的底。 */
  colors: { panel: string; text: string; sub: string; selected: string; shore: string; land: string; fill: string };
  /** 大窗口用的，都不透明：`panel` 是底，`water` 是卡片，`land` 是输入框。 */
  page: { panel: string; text: string; sub: string; selected: string; water: string; shore: string; land: string };
  accent: string;
  /** 用户把这个工具的图标放在菜单栏里了。 */
  bar: boolean;
  /** `own` 是用着工具自己配的；跟 Atlas 一样时是 Atlas 那套主题的编号，`system` 是跟系统。 */
  theme: string;
  /** 工具在清单 `looks` 里配的几套，和现在用的是哪套；`follow` 是跟 Atlas 一样。 */
  look: string;
  looks: { id: string; name: string; panel: string; text: string; selected: string; accent: string }[];
  /** 字体的 class，写在自己最外面的容器上。面板和大窗口里已经写好了。 */
  font: string;
}

const plain: Look = {
  chinese: true,
  language: "zh",
  dark: false,
  colors: { panel: "#ffffff", text: "#1d1d1f", sub: "#5c5c61", selected: "#e3e3e8", shore: "#f2f2f5", land: "#ffffff", fill: "#ffffff" },
  page: { panel: "#f4f4f6", text: "#1d1d1f", sub: "#5e5e65", selected: "#0000000f", water: "#ffffff", shore: "#e9e9ed", land: "#ffffff" },
  accent: "#0a66d0",
  bar: false,
  theme: "system",
  look: "follow",
  looks: [],
  font: "",
};

/** Atlas 只给名字。class 要写在这里，打包工具时才会带上它的样式。 */
const FONTS: Record<string, string> = { rounded: "font-['Yuanti_SC',ui-rounded]", serif: "font-[ui-serif]", mono: "font-[ui-monospace]" };
const wear = (next: Partial<Look>): Look => ({ ...plain, ...next, font: FONTS[next.font ?? ""] ?? "" });

const current = signal<Look>(wear(host.params as Partial<Look>));
export const look = () => current();
export const colors = () => current().colors;
/** 按现在的语言选一句。中文以外都给英文；要三种以上，用 `t`。 */
export const say = (zh: string, en: string) => words(current().chinese ? zh : en);

/**
 * `locales/` 里的一句，跟着用户的语言换。`locales/` 里的语言要和清单 `name` 里写的一样。
 * 用法和 `nsh/i18n` 的 `t` 一样；按键和系统里东西的叫法，在 Windows 上会换成那边的。
 */
export const t = ((key: string, options?: object) => words((translate as (key: string, options?: object) => string)(key, options))) as typeof translate;
// 只有中英文、用 `say` 的工具没有 `locales/`，日期和数字照系统的写法
effect(() => {
  const { language } = current();
  if (availableLocales().includes(language)) setLocale(language);
});

/** Atlas 没答应做一件事。 */
export class AtlasError extends Error {
  constructor(
    /** `denied` 用户没给权限，`system` 系统没给 Atlas 权限，`failed` 做了但没成。 */
    readonly code: "denied" | "system" | "failed",
    /** 哪项权限，或者哪里没成。 */
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`);
  }
}

/** 找 Atlas 做一件事。没答应就抛 `AtlasError`。 */
export async function call<T = void>(name: string, data: unknown = null): Promise<T> {
  try {
    return (await host.call(name, data as never)) as T;
  } catch (error) {
    const { message, code: refused } = error as { message: string; code?: string };
    // 清单里没写的权限，引擎直接拦下
    if (refused === "ERR_ACCESS_DENIED") throw new AtlasError("denied", name);
    const [code, ...rest] = message.replace(/^Error: /, "").split(":");
    if (code === "denied" || code === "system") throw new AtlasError(code, rest.join(":"));
    throw new AtlasError("failed", message);
  }
}

/** 不等结果，失败只写进日志。 */
export function post(name: string, data: unknown = null): void {
  call(name, data).catch((error: unknown) => console.warn(String(error)));
}

host.on("look", (next) => current.set(wear(next as Partial<Look>)));

const values = signal<Record<string, unknown>>({});
host.on("settings", (next) => values.set(next as Record<string, unknown>));
/** 全部设置现在的值。 */
export const settingValues = () => values();
/** 一项设置现在的值。用户改了，这里跟着变。 */
export const setting = <T,>(id: string): T => values()[id] as T;
/** 改一项设置，和用户自己改一样。只在用户点了开关之类的时候用；设置页里用 `saveSetting`，没存上会说。 */
export const changeSetting = (id: string, value: unknown) => call("settings.set", { id, value });
export const loadSettings = async () => values.set(await call<Record<string, unknown>>("settings.all"));

const wrong = signal<string | null>(null);
/** 现在有什么用不了，大窗口底边会写出来。 */
export const problem = () => wrong();
/** 工具现在有什么用不了，写在它的工具卡最上面和自己的大窗口里；`null` 是好了。 */
export function setProblem(text: string | null): void {
  wrong.set(text);
  post("tool.problem", { text });
}

/** 屏幕下方的一句话。 */
export const toast = (text: string, failed = false) => post("ui.toast", { text, failed });
/**
 * 弹一个小窗让用户选。返回选了第几个，关掉是 `null`。
 * 只在刚装好，或用户刚运行过命令时能用。
 */
export const ask = (text: string, options: string[]) => call<number | null>("ui.ask", { text, options });
/** 收起面板。 */
export const closePanel = () => post("ui.close");
