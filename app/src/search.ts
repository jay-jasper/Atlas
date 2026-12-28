// 打字以后显示什么。应用、命令、计算马上有；文件慢一点，接在最后面。
import { Search, Shell } from "atlas-native";
import { cleanup, computed, effect, signal, Storage } from "nsh";
import { freshRates, ratesChanged } from "./rates";
import { chinese } from "./settings";

export interface Row {
  id: string;
  kind: "answer" | "place" | "command" | "tool" | "app" | "file" | "offer" | "result";
  title: string;
  /** 应用和文件的位置，答案要复制的内容，命令和工具为空。 */
  value: string;
  /** 答案用了哪天的汇率。 */
  rates?: string;
}

/** Atlas 自己的"文件"那一页，和命令一样能搜到。 */
export const FILES_PAGE = "atlas/files";
const LIMIT = 50;
const FILES = 5;
const FILE_DELAY = 120;
const USAGE_KEY = "usage";
const FOLDERS_KEY = "folders";

/** 另外要找的文件夹，例如外接硬盘上的。 */
const extra = signal<string[]>([]);
export const folders = () => extra();
export function setFolders(list: string[]): void {
  extra.set(list);
  Search.setFolders(list);
  void Storage.setItem(FOLDERS_KEY, JSON.stringify(list));
}
export async function loadFolders(): Promise<void> {
  try {
    const list = JSON.parse((await Storage.getItem(FOLDERS_KEY)) ?? "[]") as string[];
    extra.set(list);
    Search.setFolders(list);
  } catch {
    extra.set([]);
  }
}
const fileRow = (f: { id: string; title: string; path: string }): Row => ({ id: f.id, kind: "file", title: f.title, value: f.path });
/** 最近打开过的文件，给"文件"那一页空着的时候。 */
export const recentFiles = async () => (await Search.recentFiles(LIMIT)).map(fileRow);
/** 只找文件，多列一些。 */
export const findFiles = async (text: string) => (await Search.files(text, LIMIT)).map(fileRow);

/** 现在运行着哪些应用。打开面板时读一次。 */
const running = signal<Set<string>>(new Set());
export const isRunning = (path: string) => running().has(path);
export const readRunning = () => running.set(new Set(Shell.running()));

/** 应用列表换了一批就加一，让正在显示的结果重新算。 */
const indexed = signal(0);

export async function loadApps(chinese: boolean): Promise<void> {
  await Search.loadApps(chinese);
  indexed.update((n) => n + 1);
}

type Usage = Record<string, { count: number; last: number }>;
let usage: Usage = {};

export async function loadUsage(): Promise<void> {
  try {
    usage = JSON.parse((await Storage.getItem(USAGE_KEY)) ?? "{}") as Usage;
    Search.setUsage(usage);
  } catch {
    usage = {}; // 坏了就从头记，不影响搜索
  }
}

export function recordUse(id: string): void {
  usage = { ...usage, [id]: Search.used(id) };
  void Storage.setItem(USAGE_KEY, JSON.stringify(usage));
}

const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

/** 跟着 `query` 变的结果。在组件里调用。 */
export function createSearch(query: () => string) {
  const files = signal<{ text: string; rows: Row[] }>({ text: "", rows: [] });

  effect(() => {
    const text = query().trim();
    if (text.length < 2) return;
    let current = true;
    const timer = setTimeout(async () => {
      const found = await Search.files(text, FILES);
      if (current) files.set({ text, rows: found.map(fileRow) });
    }, FILE_DELAY);
    cleanup(() => {
      current = false;
      clearTimeout(timer);
    });
  });

  // 用到汇率才下载
  effect(() => {
    if (Search.answer(query().trim(), today(), chinese())?.rates != null) void freshRates();
  });

  return computed<Row[]>(() => {
    indexed();
    ratesChanged();
    const text = query().trim();
    if (!text) return [];
    const answer = Search.answer(text, today(), chinese());
    const rows: Row[] = answer?.text ? [{ id: "answer", kind: "answer", title: answer.text, value: answer.value, rates: answer.rates ?? undefined }] : [];
    for (const hit of Search.find(text, LIMIT - FILES)) {
      rows.push({ id: hit.id, kind: hit.id === FILES_PAGE ? "place" : (hit.kind as Row["kind"]), title: hit.title, value: hit.path });
    }
    return files().text === text ? rows.concat(files().rows) : rows;
  });
}
