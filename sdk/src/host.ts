// 和 Atlas 说话。工具里不直接用 `host`，用这里带类型的函数。
import { host, signal } from "nsh";
import { words } from "./words";

/** Atlas 现在的样子，换主题和语言时会变。 */
export interface Look {
  chinese: boolean;
  dark: boolean;
  /** `land` 是卡片的底，`fill` 是盖在玻璃上的底。 */
  colors: { panel: string; text: string; sub: string; selected: string; shore: string; land: string; fill: string };
}

const plain: Look = {
  chinese: true,
  dark: false,
  colors: { panel: "#ffffff", text: "#1d1d1f", sub: "#5c5c61", selected: "#e3e3e8", shore: "#f2f2f5", land: "#ffffff", fill: "#ffffff" },
};

const current = signal<Look>({ ...plain, ...(host.params as Partial<Look>) });
export const look = () => current();
export const colors = () => current().colors;
/** 按现在的语言选一句。 */
export const say = (zh: string, en: string) => words(current().chinese ? zh : en);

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

host.on("look", (next) => current.set(next as unknown as Look));

const values = signal<Record<string, unknown>>({});
host.on("settings", (next) => values.set(next as Record<string, unknown>));
/** 一项设置现在的值。用户在工具卡里改，这里跟着变。 */
export const setting = <T,>(id: string): T => values()[id] as T;
export const loadSettings = async () => values.set(await call<Record<string, unknown>>("settings.all"));

/** 工具现在有什么用不了，写在它的工具卡最上面；`null` 是好了。 */
export const setProblem = (text: string | null) => post("tool.problem", { text });

/** 屏幕下方的一句话。 */
export const toast = (text: string, failed = false) => post("ui.toast", { text, failed });
/**
 * 弹一个小窗让用户选。返回选了第几个，关掉是 `null`。
 * 只在刚装好，或用户刚运行过命令时能用。
 */
export const ask = (text: string, options: string[]) => call<number | null>("ui.ask", { text, options });
/** 收起面板。 */
export const closePanel = () => post("ui.close");
