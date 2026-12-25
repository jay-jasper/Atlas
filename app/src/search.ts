// 打字以后显示什么。应用、命令、计算马上有；文件慢一点，接在最后面。
import { Search } from "atlas-native";
import { cleanup, computed, effect, signal, Storage } from "nsh";

export interface Row {
  id: string;
  kind: "answer" | "command" | "tool" | "app" | "file";
  title: string;
  /** 应用和文件的位置，答案要复制的内容，命令和工具为空。 */
  value: string;
}

const LIMIT = 50;
const FILES = 5;
const FILE_DELAY = 120;
const USAGE_KEY = "usage";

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

/** 跟着 `query` 变的结果。在组件里调用。 */
export function createSearch(query: () => string) {
  const files = signal<{ text: string; rows: Row[] }>({ text: "", rows: [] });

  effect(() => {
    const text = query().trim();
    if (text.length < 2) return;
    let current = true;
    const timer = setTimeout(async () => {
      const found = await Search.files(text, FILES);
      if (current) files.set({ text, rows: found.map((f) => ({ id: f.id, kind: "file" as const, title: f.title, value: f.path })) });
    }, FILE_DELAY);
    cleanup(() => {
      current = false;
      clearTimeout(timer);
    });
  });

  return computed<Row[]>(() => {
    indexed();
    const text = query().trim();
    if (!text) return [];
    const answer = Search.answer(text);
    const rows: Row[] = answer ? [{ id: "answer", kind: "answer", title: answer.text, value: answer.value }] : [];
    for (const hit of Search.find(text, LIMIT - FILES)) {
      rows.push({ id: hit.id, kind: hit.kind as Row["kind"], title: hit.title, value: hit.path });
    }
    return files().text === text ? rows.concat(files().rows) : rows;
  });
}
