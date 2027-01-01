// 大表格：CSV、TSV、JSON，最多 300 MB。整张表留在 Atlas 那边，工具只拿看得见的几行，几十万行也不卡；只读，用户的文件从不改。
// 用户选的、拖进来的文件不用另要权限，别的要 `files.read:文件夹`；导出要能写那个文件夹。看完记得 `close()`，工具停了也会自动放掉。
import { AtlasError, call, errorOf, why } from "./host";
import { type Job, job, type JobOptions, listen, type Stop } from "./job";

export interface TableColumn {
  /** 空着的写成“第 2 列”，重名的加编号。 */
  name: string;
  /** 整列都是数，适合靠右写。 */
  number: boolean;
}
export interface TableAbout {
  /** `tree` 是排不成表的 JSON，或者写错了的：没有行和列，只能用 `text()` 拿原文。 */
  kind: "table" | "tree";
  /** 文件名，或者打开时给的 `name`。 */
  name: string;
  rows: number;
  columns: TableColumn[];
  json: boolean;
  /** 是 JSON，而且不大，`text()` 拿得到，能按层看。 */
  tree: boolean;
  /** 表格在 JSON 的哪个键里，最外面就是空的。 */
  base: string;
  encoding: string;
  delimiter: string;
  /** 有几行的格数和标题不一样。 */
  odd: number;
  /** 引号没配上的是第几行，后面可能读错了。 */
  openQuote: number | null;
  /** JSON 在第几行附近写错了。 */
  wrong: number | null;
}
/** `column` 从 0 数。`over`、`under` 按数比；`empty`、`filled` 不用写 `text`。 */
export interface TableFilter {
  column: number;
  how: "has" | "hasnt" | "is" | "isnt" | "over" | "under" | "empty" | "filled";
  text?: string;
}
/** 数按大小排，文字里的数字也按大小；空着的总在最后。 */
export interface TableSort {
  column: number;
  down?: boolean;
}
/** `excel` 是给 Excel 打开的 CSV，中文不会乱码。 */
export type TableFormat = "csv" | "excel" | "tsv" | "json" | "markdown";
/** 一格的全文。`path` 像 `data[3].name`，不是 JSON 就是空的；`row` 是原来第几行，从 1 数；`missing` 是这一行没有这一项。 */
export interface TableCell {
  text: string;
  path: string;
  row: number;
  missing: boolean;
}
export interface TableOptions {
  /** 不写就自动认。 */
  encoding?: "UTF-8" | "GBK" | "Big5" | "Shift JIS" | "Windows-1252" | "UTF-16 LE" | "UTF-16 BE";
  /** 一个英文符号，不写就自动认。 */
  delimiter?: string;
  /** 第一行不是标题。 */
  headless?: boolean;
  /** 读表格的程序断了，自己重新读了一遍。怎么筛、怎么排还在，文件可能变了，看得见的几行再问一次。 */
  onAgain?: (about: TableAbout) => void;
  /** 开不下去了，要重新打开。 */
  onEnd?: (why: string) => void;
}
/** 开着的一张表。行都从 0 数，是筛选、排序以后的第几行；`to` 那一行不算。 */
export interface TableSheet {
  readonly about: TableAbout;
  /** 换一种看法，返回剩几行。后面问的、复制的、导出的都照它；什么都不写是回到原来。 */
  view: (look?: { filters?: TableFilter[]; sort?: TableSort | null }) => Promise<number>;
  /** 几行，每行第一项是它原来第几行，后面才是各列。一格最多 200 个字，全文用 `cell`。一次最多 16 MB。 */
  rows: (from: number, to: number) => Promise<string[][]>;
  /** 找一段字，不分大小写，返回在第几行第几列，最多一万处。 */
  find: (text: string) => Promise<[row: number, column: number][]>;
  /** 一格的全文，没有这一格是 `null`。 */
  cell: (row: number, column: number) => Promise<TableCell | null>;
  /** 整份原文，最多 2 MB，再大抛 `limit`。 */
  text: () => Promise<string>;
  /** 一块写成别的格式，给剪贴板用。`columns` 不写是全部，`head` 是带上标题。最多 16 MB，再多抛 `limit`，用 `export`。 */
  copy: (block: { from: number; to: number; columns?: number[]; as: TableFormat; head?: boolean }) => Promise<string>;
  /** 看着的这些行存成新文件，放进 `folder`。同名的加编号，绝不盖掉别的。返回存在哪。 */
  export: (to: { as: TableFormat; folder: string }, options?: JobOptions) => Job<{ path: string; name: string }>;
  /** 不要了，放掉。 */
  close: () => void;
}

function sheetOf(id: string, about: () => TableAbout, close: () => void): TableSheet {
  // 每次问都带上怎么看：那边断了重开，也不会变回原来的顺序
  let view: object | null = null;
  const ask = <T>(what: string, more: object = {}) => call<T>("table.ask", { ...more, of: id, do: what, view });
  return {
    get about() { return about(); },
    view({ filters = [], sort = null } = {}) { view = { filters, sort }; return ask("view"); },
    rows: (from, to) => ask("rows", { from, to }),
    find: (text) => ask("find", { text }),
    cell: (row, column) => ask("cell", { row, column }),
    text: () => ask("text"),
    copy: (block) => ask("copy", block),
    export: (to, options) => job("table.ask", { ...to, of: id, do: "export", view }, options),
    close,
  };
}
function opening(data: object, { onAgain, onEnd, ...how }: TableOptions): Job<TableSheet> {
  let now: TableAbout | undefined;
  let stop: Stop | undefined;
  let closed = false;
  let ready = () => {};
  let fail = (_: Error) => {};
  const first = new Promise<void>((resolve, reject) => { ready = resolve; fail = reject; });
  first.catch(() => {}); // 还没等它就先没成的，下面会再抛
  const hear = ({ about }: { about: TableAbout }) => {
    const again = now !== undefined;
    now = about;
    if (again) onAgain?.(about);
    else ready();
  };
  const end = (code: string) => {
    if (now) onEnd?.(why(code));
    else fail(errorOf(code));
  };
  const close = () => {
    closed = true;
    stop?.();
    fail(new AtlasError("failed", "stopped"));
  };
  const open = async () => {
    stop = await listen("table.open", { ...how, ...data }, hear, end);
    if (closed) stop();
    await first;
    return sheetOf(stop.id, () => now!, close);
  };
  return Object.assign(open(), { stop: close });
}

export const table = {
  /**
   * 打开一张表：文件的位置，或者现成的一段文字。读好了才返回，大的要等几秒，`stop()` 是不等了。编码、分隔符自动认，也能在 `options` 里写明。
   * Excel 文件抛 `failed: table.excel`，要先另存成 CSV。返回的 `view`、`rows`、`find`、`cell`、`text`、`copy`、`export` 见 `TableSheet`，导出要能写那个文件夹。用完要 `close()`。
   */
  open: (from: string | { text: string; name?: string }, options: TableOptions = {}): Job<TableSheet> => opening(typeof from === "string" ? { path: from } : from, options),
};
