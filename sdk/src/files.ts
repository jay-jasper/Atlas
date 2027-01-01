// 文件。用户在对话框里选的、在别的应用里选中的，不用另外给权限；别的要在清单里写 `files.read:~/Downloads` 或 `files.write:~/Downloads`（能写就能读），第一次用到时 Atlas 会问。
// 路径都能写 `~/…`。登录文件、密钥、浏览器和钥匙串的数据，给了上层文件夹也读不到。
import { call } from "./host";
import { job, type JobOptions, listen } from "./job";
import { large, same, scan, space, weigh } from "./scan";

export interface OpenedFile {
  name: string;
  text: string;
  /** 选的是压缩包时，里面的文字文件。 */
  inside: { name: string; text: string }[];
}
/** 时间都是 1970 年以来的毫秒。 */
export interface FileInfo {
  path: string;
  /** 已经不在了，下面的都没有。 */
  gone?: true;
  name: string;
  folder: boolean;
  link: boolean;
  /** 文件夹是 0。 */
  size: number;
  changed: number;
  made: number;
  /** 什么时候放进这个文件夹的。Windows 上和 `made` 一样。 */
  added: number;
  /** 照片是哪天拍的，例如 `2026-12-25`。`info` 写了 `taken` 才有，没记着就没有。 */
  taken?: string;
}
/** `to` 是新的完整路径，`into` 是放进哪个文件夹、名字不变，写一个。 */
export type FileStep = { from: string } & ({ to: string } | { into: string });
export interface Carried {
  /** 给 `files.undo`；什么都没动是 `null`。 */
  undo: string | null;
  /** 做成的，和真正放在哪：同名的会加编号。 */
  done: { from: string; to: string }[];
  /** 没做成的。`why` 和 `AtlasError` 的写法一样。 */
  failed: { path: string; why: string }[];
}
export interface CarryOptions extends JobOptions {
  /** 那里有同名的：`keep`（默认）两个都留，`replace` 旧的进废纸篓。 */
  same?: "keep" | "replace";
}

export interface Bundle {
  path: string;
  /** 里面那个文件，和它真正在哪；读不了是 `null`。 */
  page: string | null;
  real: string | null;
  /** 这一份真正在哪。 */
  at: string | null;
  link: boolean;
  /** 替身写着指向哪。 */
  target: string | null;
  /** 0 是直接放在这里，1 是在一层分类文件夹里。 */
  depth: number;
  /** 指着的地方已经不在了；里面没有要找的文件；指到了用户没让看的地方，这是那里的位置。 */
  broken?: true;
  empty?: true;
  away?: string;
}
/** 要找的一种写法。`like` 是正则，一行一行地对；`whole` 是整个文件一起对，有括号的只给括号里的。`end` 是只看这种扩展名。 */
export interface Finding { id: string; like: string; end?: string; whole?: boolean }
export interface Skimmed {
  path: string;
  /** 有一个文件变了，它就变。 */
  print: string;
  files: number;
  /** 太多、太大或者是登录文件，没有全看。 */
  partial: boolean;
  hits: { id: string; file: string; line: number; text: string }[];
}

/** 文字文件，自动认 UTF-8、UTF-16、GBK。最多 16 MB，再大的用 `lines` 或者 `part`。 */
function read(path: string): Promise<string>;
/**
 * 读成现成的数据，空文件是 `null`，写坏了抛 `failed`、`detail` 是 `line 3`。
 * 编程助手那些夹着密钥的设置（`~/.claude.json`、`.mcp.json`、`~/.codex/config.toml` 等）只有写了 `mask` 才能读：
 * 认得的几处照样给，密钥换成 `••••••`，不给看的写成 `…`。
 */
function read<T = unknown>(path: string, options: { as: "json" | "toml"; mask?: boolean }): Promise<T | null>;
function read(path: string, options?: { as: "json" | "toml"; mask?: boolean }): Promise<unknown> {
  return job<{ text?: string; data?: unknown }>("files.read", { path, ...options }).then((got) => (options ? got.data : got.text));
}

/** 用浏览器打开网址，也收 `mailto:` 和 App Store 的 `macappstore://`。要 `links.open`，只有用户刚用过这个工具才行。 */
export const openLink = (url: string) => call<boolean>("links.open", { url });

/** 到了用户定好的时候打开网址、别的应用的链接，或者文件、文件夹。和 `openLink` 不一样，用户没在用这个工具也行，所以要单独的 `links.visit`。程序和脚本不开。 */
export const visit = (to: string) => call<boolean>("links.visit", { to });

export const files = {
  /** 弹窗选一个文件来读；取消是 `null`。`types` 是扩展名。 */
  open: (types: string[]) => call<OpenedFile | null>("files.open", { types }),
  /** 弹窗选文件或文件夹，返回在哪；取消是空的。选过的以后都能读写。 */
  pick: (options: { types?: string[]; many?: boolean; folders?: boolean; files?: boolean } = {}) => call<string[]>("files.pick", options),
  /** 用户选中、拖进来的文件平时只在这次开着时能用；要一直记着的（例如收进待办的），用这个留下，重开以后也能打开。别的路径不理。 */
  remember: (paths: string[]) => call("files.remember", { paths }),
  /** 弹窗选个位置存；取消是 `null`。 */
  save: (name: string, text: string) => call<{ name: string } | null>("files.save", { name, text }),
  /** 在访达里显示。都不在了是 `false`。只有用户刚用过这个工具才行。 */
  reveal: (path: string | string[]) => call<boolean>("files.reveal", { paths: [path].flat() }),
  /** 用默认的应用打开，或者用 `app`（应用的编号或位置，`text-editor` 是默认的文字编辑器）。没有 `app` 时不打开程序和脚本。只有用户刚用过这个工具才行。 */
  launch: (path: string | string[], app?: string) => call<boolean>("files.launch", { paths: [path].flat(), app }),

  /** 打开系统的打印窗口，由用户按打印；交给打印机了是 `true`，取消是 `false`。认 PDF、图片、文字，别的抛 `unsupported`。只有 Mac，而且用户刚用过这个工具才行。 */
  print: (path: string) => job<boolean>("files.print", { path }),
  /** 访达的标签，和 `paths` 一一对应；文件没有了的是 `null`。只有 Mac。 */
  tags: (paths: string[]) => job<(string[] | null)[]>("files.tags", { paths }),
  /** 整个换成这几个标签，空的是全去掉；返回写进去的。颜色由访达按名字配。要能写这个文件。只有 Mac。 */
  setTags: (path: string, tags: string[]) => job<string[]>("files.setTags", { path, tags }),

  /** 见上面的 `read`。 */
  read,
  /** Markdown 和它开头用 `---` 夹着的那段。`wrong` 是那段写坏了，在第几行；没有那段时 `fields` 是 `null`。 */
  header: (path: string) => job<{ text: string; data: { fields: Record<string, unknown> | null; wrong?: number } }>("files.read", { path, as: "header" }).then(({ text, data }) => ({ text, ...data })),
  /** 读文字，并给出这一份的 SHA-256：以后要确认“还是用户看过的那一版”就用它。 */
  readSeen: (path: string) => job<{ text: string; sha256: string }>("files.read", { path, seen: true }),
  /** 从第 `from` 个字节起读 `length` 个，返回 base64。 */
  part: (path: string, from: number, length: number) => job<{ bytes: string }>("files.read", { path, from, length, as: "bytes" }).then((got) => got.bytes),
  /** 一行一个 JSON 的大文件，只拿 `pick` 里的几项（`a.b` 是里面一层）。下次把 `next` 当 `from`，接着读新加的。
   * `has` 是行里要有其中一段字才看，能快很多；`most` 是一次最多几行，`more` 是后面还有。 */
  lines: <T = Record<string, unknown>>(path: string, pick: string[], from = 0, options: { has?: string[]; most?: number } = {}) => job<{ rows: T[]; next: number; more: boolean }>("files.lines", { path, pick, from, ...options }),
  /** 别的软件的 JSON 设置，只看最外层的几项。没有这个文件是空的，连文件夹都没有抛 `gone`。 */
  json: <T = Record<string, unknown>>(path: string, pick: string[]) => job<{ values: Partial<T>; sha256: string | null }>("files.json", { path, pick }),
  /**
   * 只改 JSON 设置里的一项，别的一个字符都不动，先备份。`at` 是一层层的名字，`value` 不写是去掉这一项。
   * `sha256` 是 `json` 给的，看过以后别人改过就不写。`preview` 只说会改哪几行、备份会放在哪个文件夹。
   */
  setJson: (path: string, at: string[], value: unknown, sha256: string | null, options: { preview?: boolean } = {}) =>
    job<{ minus: string[]; plus: string[]; backup?: string }>("files.setJson", { path, at, value, sha256, try: options.preview }),
  /** 算指纹。 */
  hash: (path: string, kinds: readonly ("md5" | "sha1" | "sha256" | "sha384" | "sha512")[], options?: JobOptions) => job<Record<string, string>>("files.hash", { path, kinds }, options),
  /** 文件夹里有什么，不进里面一层。平时不给藏起来的。写了 `deep` 是里面每一层的文件，只要 `types` 这几种扩展名、`since`（毫秒）以后变过的。 */
  list: (path: string, options: { hidden?: boolean; deep?: boolean; types?: string[]; since?: number } = {}) => job<FileInfo[]>("files.list", { path, ...options }),
  /** 一个文件夹算一份的东西：找出里面有 `main`（例如 `SKILL.md`）的文件夹，分类文件夹里的也找。只写 `end` 是一个文件算一份。 */
  bundles: (path: string, options: { main: string; skip?: string[] } | { end: string; skip?: string[] }) => job<Bundle[]>("files.bundles", { path, ...options }),
  /** 每份（文件夹或文件）算一个指纹，顺便找几种写法在第几行，内容不用读过来。和 `paths` 一一对应，不在了是 `null`。 */
  skim: (paths: string[], find: Finding[] = [], options?: JobOptions) => job<(Skimmed | null)[]>("files.skim", { paths, find }, options),
  /** 这几个文件或文件夹多大、什么时候变的。不在了的只有 `gone`。 */
  /** 和 `paths` 一一对应。`taken` 是顺便看照片哪天拍的，要打开每个文件，慢一点。 */
  info: (paths: string[], options: { taken?: boolean } = {}) => job<FileInfo[]>("files.info", { paths, ...options }),
  /** 文件的图标，能直接当图片地址，和 `paths` 一一对应；没有就是 `null`。同一种文件问一次就够。 */
  icons: (paths: string[], size = 48) => job<(string | null)[]>("files.icons", { paths, size }),
  /** 用系统的索引按名字找，不翻硬盘。`within` 默认是个人文件夹，要能读它。跳过程序自己放东西的地方。 */
  find: (text: string, options: { within?: string; folders?: boolean; types?: string[]; limit?: number } = {}) => call<string[]>("files.find", { text, ...options, path: options.within ?? "~" }),
  /** 变了就告诉你，返回停下用的。变得太多只说 `many`，自己重新读一遍。`deep` 是 `false` 就不看里面一层层的。 */
  watch: (paths: string[], changed: (what: { paths: string[]; many?: boolean }) => void, onEnd?: (why: string) => void, options: { deep?: boolean } = {}) => listen("files.watch", { paths, ...options }, changed, onEnd),

  /** 写整个文件，写到一半断电也不会坏。`append` 是接在后面，`fresh` 是有同名的就加编号。返回真正写在哪。 */
  write: (path: string, text: string, options: { append?: boolean; fresh?: boolean } = {}) => job<string>("files.write", { path, text, ...options }),
  /** 新建文件夹，上层没有的一起建。返回在哪。 */
  /** 把文字存在用户亲手交来的文件旁边，不用另要权限：名字是它的加上 `add`，扩展名是 `end`（txt、md、srt、ass、vtt、csv、json）。有同名的加编号。返回存在哪，接着能读。 */
  beside: (file: string, text: string, name: { end: string; add?: string }) => job<string>("files.beside", { beside: file, text, ...name }),
  /** 建文件夹，上面缺的几层一起建；已经有了也行。返回它真正在哪。 */
  makeDir: (path: string) => job<string>("files.makeDir", { path }),
  /** 搬，或者改名。绝不盖掉已有的，互相换名字也行。 */
  move: (plan: FileStep[], { onProgress, ...options }: CarryOptions = {}) => job<Carried>("files.move", { plan, ...options }, { onProgress }),
  /** 抄一份，写法和 `move` 一样。 */
  copy: (plan: FileStep[], { onProgress, ...options }: CarryOptions = {}) => job<Carried>("files.copy", { plan, ...options }, { onProgress }),
  /** 移到废纸篓。 */
  trash: (paths: string[]) => job<Carried>("files.trash", { paths }),
  /** 撤销一次搬、抄、删。工具重开以后也行，留最近 50 次。`missed` 是没放回去的。 */
  undo: (id: string) => job<{ missed: string[] }>("files.undo", { id }),
  /**
   * 搬、抄、删到一半断了电、崩了或者被叫停的那一批，没有就是 `null`；`undo` 交给 `files.undo` 就放回去，`count` 是动过几个。
   * 工具一开就问一次，告诉用户；同一批只说一次。
   */
  unfinished: () => job<{ undo: string; count: number } | null>("files.unfinished", {}),

  /**
   * 一批一起改名，都留在原来的文件夹里。用户亲手交来的文件不用另要权限。互相换名字、只改大小写都行；
   * 绝不盖掉别的，有一个不成就全部退回。返回改完以后各在哪。
   */
  rename: (plan: { from: string; name: string }[]) => job<string[]>("files.rename", { plan }),
  /** 撤销这个工具最近一次 `rename`，返回几个。改到一半断电、重开以后也行。 */
  undoRename: () => job<number>("files.undoRename", {}),

  /** 打开废纸篓。这两个都只有用户刚用过这个工具才行。 */
  showTrash: () => call<boolean>("files.showTrash"),
  /** 打开系统设置里“完全磁盘访问权限”那一页。Windows 上没有。 */
  askAccess: () => call<boolean>("files.askAccess"),
  // 量磁盘，写法见 `scan.ts`
  scan, same, large, weigh, space,
};
