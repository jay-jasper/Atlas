// 写测试用的假 Atlas：`import { fake } from "atlas-sdk/test"`。只在测试里引，不会进工具的安装包。
import { CALLS } from "./needs";

type Answer = unknown | ((data: any) => unknown);
export interface FakeOptions {
  /** 工具的清单，`import manifest from "./atlas.json"`。写了就照里面的权限拦，设置也从里面取默认的。 */
  manifest?: { permissions?: Record<string, unknown>; settings?: { id: string; default?: unknown; value?: unknown }[]; runs?: Record<string, { program: string }> };
  /** 用户答应了哪些权限；不写就是清单里的全部。两样都不写就什么都不拦。 */
  permissions?: string[];
  /** 用户亲手交给工具的文件和文件夹，不用权限也能读写。`files.pick` 给出来的会自动算上。 */
  handed?: string[];
  /** 设置现在的值，盖在清单的默认值上面。 */
  settings?: Record<string, unknown>;
  /** 界面用中文还是英文，默认中文。 */
  chinese?: boolean;
  /** 每个调用怎么回答：写值，或者写函数。函数里抛 `new Error("gone:~/a.txt")` 就是没做成，冒号前面是 `AtlasError` 的 `code`。 */
  [call: string]: Answer;
}
export interface FakeAtlas {
  /** 交给 `open`：`open("./App.tsx", { platform: "macos", host: atlas.host })`。 */
  host: { params: { chinese: boolean }; handlers: Record<string, (data: any) => Promise<any>> };
  /** 工具叫过几次、每次给了什么。被拦下的也算。 */
  calls: <T = any>(name: string) => T[];
  /** 弹过的提示里写了什么。 */
  toasts: () => string[];
  /** 中途换一个回答。 */
  answer: (name: string, answer: Answer) => void;
}

const OPTIONS = ["manifest", "permissions", "handed", "settings", "chinese"];
const EMPTY: Record<string, unknown> = { list: [], yes: false, number: 0, text: "" };
const home = (path: string) => path.replace(/^(\/Users\/[^/]+|[A-Z]:\\Users\\[^\\]+)(?=[/\\]|$)/, "~").replace(/\\/g, "/");
const under = (path: string, folder: string) => home(path) === home(folder) || home(path).startsWith(`${home(folder).replace(/\/$/, "")}/`);
const texts = (value: unknown): string[] => (typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(texts) : []);
function reaches(url: string, granted: string[]): boolean {
  const host = /^[a-z]+:\/\/(?:[^/@]*@)?([^/:?#]+)/i.exec(url)?.[1]?.toLowerCase() ?? "";
  return granted.some((one) => {
    if (one === "network.any") return true;
    if (!one.startsWith("network:")) return false;
    const wanted = one.slice(8).toLowerCase();
    return wanted.startsWith("*.") ? host.endsWith(wanted.slice(1)) : host === wanted;
  });
}

/**
 * 一个假的 Atlas。没写怎么回答的调用：没有结果的当作做成了，要列表的给空的；要一份具体东西的会直说缺哪一个。
 * 权限照真的拦，所以清单里漏写的权限，测试里就能发现。
 */
export function fake(options: FakeOptions = {}): FakeAtlas {
  const { manifest, settings: changed = {}, chinese = true } = options;
  const granted = options.permissions ?? (manifest ? Object.keys(manifest.permissions ?? {}) : null);
  const handed = [...(options.handed ?? [])];
  const values: Record<string, unknown> = { ...Object.fromEntries((manifest?.settings ?? []).map((one) => [one.id, one.default ?? one.value])), ...changed };
  const asked: { name: string; data: any }[] = [];
  const answers: Record<string, Answer> = {
    "settings.all": () => ({ ...values }),
    "settings.set": ({ id, value }: { id: string; value: unknown }) => void (values[id] = value),
    "db.run": (steps: unknown[]) => steps.map(() => []),
    "tools.can": false,
    ...Object.fromEntries(Object.entries(options).filter(([name]) => !OPTIONS.includes(name))),
  };
  /** 没答应的抛 `denied`，和真的一样。 */
  function guard(name: string, data: any): void {
    const [needs, , touches = ""] = CALLS[name] ?? ["", ""];
    if (!granted) return;
    if (needs && !granted.includes(needs)) throw new Error(`denied:${needs}`);
    for (const one of touches.split(" ").filter(Boolean)) {
      const [field = "", kind = ""] = one.split(":");
      for (const path of texts(data?.[field])) {
        // 包里自带的声音不用权限
        if (name === "sounds.keys" && path.startsWith("assets/") && !path.includes("..")) continue;
        const kinds = kind === "write" ? ["files.write:"] : ["files.read:", "files.write:"];
        // 在旁边放新的，用户交来的就行，也可以是能写的文件夹
        const allowed = handed.some((folder) => under(path, folder)) || granted.some((grant) => kinds.some((start) => grant.startsWith(start) && under(path, grant.slice(start.length))));
        if (!allowed) throw new Error(`denied:files.${kind === "write" ? "write" : "read"}:${path}`);
      }
    }
    if (name.startsWith("net.") && typeof data?.url === "string" && !reaches(data.url, granted)) throw new Error(`denied:network:${data.url}`);
    // 跑的是清单 `runs` 里的一条，权限按它用的命令算
    const program = name.startsWith("shell.") && typeof data?.run === "string" ? manifest?.runs?.[data.run]?.program : undefined;
    if (program && !granted.includes(`shell:${program}`)) throw new Error(`denied:shell:${program}`);
  }
  async function reply(name: string, data: any): Promise<unknown> {
    asked.push({ name, data });
    guard(name, data);
    if (name in answers) {
      const answer = answers[name];
      const made = (typeof answer === "function" ? await answer(data) : answer) ?? null;
      if (name.startsWith("files.pick")) handed.push(...texts(made));
      return made;
    }
    const gives = CALLS[name]?.[1] ?? "";
    if (gives === "thing") throw new Error(`failed:fake() 里没写 "${name}" 怎么回答`);
    return EMPTY[gives] ?? null;
  }
  const names = new Set([...Object.keys(CALLS), ...Object.keys(answers)]);
  return {
    host: { params: { chinese }, handlers: Object.fromEntries([...names].map((name) => [name, (data: any) => reply(name, data)])) },
    calls: <T,>(name: string) => asked.filter((one) => one.name === name).map(({ data }) => {
      if (typeof data?.job !== "string") return data as T;
      const { job: _, ...rest } = data; // 做得久的事都带一个编号，每次不一样，测试里用不上
      return rest as T;
    }),
    toasts: () => asked.filter((one) => one.name === "ui.toast").map((one) => one.data.text),
    answer: (name, answer) => void (answers[name] = answer),
  };
}
