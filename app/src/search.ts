// 打字以后显示什么。应用、命令、计算马上有；文件慢一点，接在最后面。
import { Search, Shell } from "atlas-native";
import { cleanup, computed, effect, localeSettings, signal, Storage } from "nsh";
import { chainOf } from "./chains";
import { isSetting, PLAIN } from "./find";
import { readOnly, withinOf } from "./only";
import { pref, setPref, type Source } from "./prefs";
import { freshRates, ratesChanged } from "./rates";
import { chinese } from "./settings";
import { colorOf, isPath, linkOf } from "./spot";
import { goOn, SUMS_PAGE } from "./sums";
import { t } from "./text";
import { thingOf } from "./things";
import { askTime } from "./when";

export interface Row {
  id: string;
  /** `go` 是没搜到时的去处，`chain` 是连着做的几步。 */
  kind: "answer" | "link" | "color" | "place" | "command" | "chain" | "setting" | "tray" | "tool" | "app" | "system" | "folder" | "file" | "offer" | "result" | "go";
  title: string;
  /** 应用和文件的位置，系统设置的地址，答案要复制的内容，命令和工具为空。 */
  value: string;
  /** 靠哪个词找到的，名字自己对得上就没有。 */
  via?: string;
  /** 系统设置里的一处，写它在哪一页。 */
  page?: string;
  /** 答案用了哪天的汇率。 */
  rates?: string;
  /** 答案是算什么得来的，要记进“算过的”。 */
  asked?: string;
  /** 颜色那几行的色块。 */
  tint?: string;
  /** 写在右边的话。 */
  note?: string;
  /** 文件多大，字节；什么时候改的，1970 年以来的秒数。 */
  size?: number;
  changed?: number;
}

/** Atlas 自己的"文件"那一页，和命令一样能搜到。 */
export const FILES_PAGE = "atlas/files";
const LIMIT = 50;
const FILES = 5;
/** 写了条件的，就是在找文件，多列一些。 */
const WIDE = 30;
/** 系统设置一页里的分项，最多列几处。 */
const PARTS = 3;
const FILE_DELAY = 120;
/** 按里面的字找要问得久一点，等手停下来再问。 */
export const WITHIN_DELAY = 300;
const USAGE_KEY = "usage";
const LEARNED_KEY = "learned";
/** 最多记这么多种打法，旧的先忘。 */
const LEARNED_MOST = 400;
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
const fileRow = (f: { id: string; kind: string; title: string; path: string; size?: number | null; changed?: number | null }): Row => ({ id: f.id, kind: f.kind === "folder" ? "folder" : "file", title: f.title, value: f.path, size: f.size ?? undefined, changed: f.changed ?? undefined });
/** 用户说了以后别显示的；文件夹里的也算。 */
const isGone = (row: Row) => pref("hidden").some(({ id }) => row.id === id || row.value === id || (id.startsWith("/") && row.value.startsWith(`${id}/`)));
const kept = (rows: Row[]) => (pref("hidden").length ? rows.filter((row) => !isGone(row)) : rows);
/** 文件按什么排：空的是最像的在前。 */
export type FileSort = "" | "new" | "big";
/** 最近打开过的文件，给"文件"那一页空着的时候。 */
export const recentFiles = async () => kept((await Search.recentFiles(LIMIT)).map(fileRow));
/** 按里面的字找，最近一次找完的是哪几个字。还没找完时不能说“没有”。 */
const looked = signal("");
export const lookedFor = () => looked();
/** 里面写着这些字的文件，最近改的在前。 */
export async function findWithin(text: string, sort: FileSort = "", limit = LIMIT): Promise<Row[]> {
  const { name, only } = readOnly(withinOf(text) ?? text);
  if (name.length < 2) return [];
  const rows = kept((await Search.filesWith(name, only, sort, limit)).map(fileRow));
  looked.set(text.trim());
  return rows;
}
/** 只找文件，多列一些。 */
export async function findFiles(text: string, sort: FileSort = ""): Promise<Row[]> {
  const { name, only } = readOnly(text);
  return kept((await Search.files(name, only, sort, LIMIT)).map(fileRow));
}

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
/** 打了什么字以后选了哪一条，只存在这台电脑上。 */
let learned: Record<string, Usage> = {};

export async function loadUsage(): Promise<void> {
  try {
    usage = JSON.parse((await Storage.getItem(USAGE_KEY)) ?? "{}") as Usage;
    Search.setUsage(usage);
  } catch {
    usage = {}; // 坏了就从头记，不影响搜索
  }
  try {
    learned = JSON.parse((await Storage.getItem(LEARNED_KEY)) ?? "{}") as Record<string, Usage>;
    Search.setLearned(learned);
  } catch {
    learned = {};
  }
}

/** 用户打了这几个字，然后选了它：下次打同样的字，它靠前。 */
export function learnPick(text: string, id: string): void {
  if (!text.trim() || !pref("learn")) return;
  const { typed, count, last } = Search.learn(text, id);
  const newest = (picks: Usage) => Math.max(...Object.values(picks).map((one) => one.last));
  const all = Object.entries({ ...learned, [typed]: { ...learned[typed], [id]: { count, last } } });
  learned = Object.fromEntries(all.sort((a, b) => newest(b[1]) - newest(a[1])).slice(0, LEARNED_MOST));
  void Storage.setItem(LEARNED_KEY, JSON.stringify(learned));
}

/** 用过几次。 */
export const usedCount = (id: string) => usage[id]?.count ?? 0;
export function recordUse(id: string): void {
  if (!pref("learn")) return;
  usage = { ...usage, [id]: Search.used(id) };
  void Storage.setItem(USAGE_KEY, JSON.stringify(usage));
}

/** 忘掉用过什么、打了什么选了什么。 */
export function forgetPicks(): void {
  [usage, learned] = [{}, {}];
  Search.setUsage({});
  Search.setLearned({});
  void Storage.removeItem(USAGE_KEY);
  void Storage.removeItem(LEARNED_KEY);
}

const PAST_KEY = "past";
const PAST_MOST = 50;
/** 上次搜过的，新的在前。 */
const searched = signal<string[]>([]);
export const past = () => (pref("history") ? searched() : []);
export async function loadPast(): Promise<void> {
  try {
    const saved = JSON.parse((await Storage.getItem(PAST_KEY)) ?? "[]") as unknown[];
    searched.set(saved.filter((one): one is string => typeof one === "string"));
  } catch (error) {
    console.warn(String(error)); // 坏了就从头记
  }
}
export function remember(text: string): void {
  const plain = text.trim();
  if (!plain || !pref("history")) return;
  searched.update((all) => [plain, ...all.filter((one) => one !== plain)].slice(0, PAST_MOST));
  void Storage.setItem(PAST_KEY, JSON.stringify(searched()));
}
export function forgetPast(): void {
  searched.set([]);
  void Storage.removeItem(PAST_KEY);
}

const isPinned = (id: string) => pref("pinned").includes(id);
export { isPinned };
export const togglePin = (id: string) => setPref("pinned", isPinned(id) ? pref("pinned").filter((one) => one !== id) : [...pref("pinned"), id]);
export const hide = (row: Row) => setPref("hidden", [...pref("hidden").filter((one) => one.id !== row.id), { id: row.id, title: row.title }]);
export const unhide = (id: string) => setPref("hidden", pref("hidden").filter((one) => one.id !== id));

const sourceOf = ({ kind }: Row): Source => (kind === "app" || kind === "system" || kind === "setting" ? kind : kind === "file" || kind === "folder" ? "file" : "command");
export const searches = (source: Source) => !pref("off").includes(source);
/** 置顶的在前；用户排过各种东西的先后，就照他排的。 */
function arrange(rows: Row[], first?: (row: Row) => boolean): Row[] {
  const mine = pref("order") === "mine" ? pref("sources") : null;
  const place = (row: Row) => (first?.(row) ? 0 : isPinned(row.id) ? 1 : 2);
  const turn = (row: Row) => (mine ? (mine.indexOf(sourceOf(row)) + 1 || mine.length + 1) : 0);
  return rows.map((row, i) => ({ row, i })).sort((a, b) => place(a.row) - place(b.row) || turn(a.row) - turn(b.row) || a.i - b.i).map(({ row }) => row);
}

/** 用户在哪个时区：自己选的城市，没选就是电脑的。 */
const zone = () => pref("city") || localeSettings().timeZone;
const celsius = () => (pref("degrees") === "auto" ? localeSettings().temperatureUnit === "celsius" : pref("degrees") === "c");
const answerOf = (text: string) => Search.answer(text, today(), chinese(), pref("currency"), celsius());
const WEEK = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/** 一眼就认得出的：网址、颜色、时间、算式。 */
function spotted(text: string): Row[] {
  const link = linkOf(text);
  if (link) return [{ id: `link:${link}`, kind: "link", title: link, value: link, note: t("spot.link") }];
  const color = colorOf(text);
  if (color) return color.all.map((one) => ({ id: `color:${one.name}`, kind: "color" as const, title: one.text, value: one.text, note: one.name, tint: color.hex }));
  const more = goOn(text);
  const answer = answerOf(more ?? text);
  if (answer?.text) return [{ id: "answer", kind: "answer", title: answer.text, value: answer.value, rates: answer.rates ?? undefined, asked: more ?? text, note: more ?? undefined }];
  const when = askTime(text, Date.now(), zone());
  if (!when) return [];
  const hours = Math.abs(when.ahead);
  const note = [when.place ? (chinese() ? when.place.zh : when.place.en) : t("when.here"), t(`when.${WEEK[when.weekday]!}`), hours ? t(when.ahead > 0 ? "when.ahead" : "when.behind", { hours }) : ""].filter(Boolean).join(t("guide.and"));
  return [{ id: "answer", kind: "answer", title: when.time, value: when.time, note }];
}

const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

/** 跟着 `query` 变的结果。在组件里调用。 */
/** `first` 里的排最前，例如能处理选中内容的命令。 */
export function createSearch(query: () => string, first?: (row: Row) => boolean) {
  const files = signal<{ text: string; rows: Row[] }>({ text: "", rows: [] });

  effect(() => {
    const text = query().trim();
    const path = isPath(text);
    const within = withinOf(text) !== null;
    if (!path && !within && (text.length < 2 || !searches("file") || linkOf(text) || colorOf(text))) return;
    let current = true;
    const timer = setTimeout(async () => {
      if (within) {
        const rows = (await findWithin(text, "", WIDE)).map((row) => ({ ...row, note: t("files.matched") }));
        return void (current && files.set({ text, rows }));
      }
      const { name, only, any } = readOnly(text);
      const found = path ? await Search.inside(text) : await Search.files(name, only, "", any ? WIDE : FILES);
      if (current) files.set({ text, rows: kept(found.map(fileRow)) });
    }, path ? 0 : within ? WITHIN_DELAY : FILE_DELAY);
    cleanup(() => {
      current = false;
      clearTimeout(timer);
    });
  });

  // 用到汇率才下载
  effect(() => {
    if (answerOf(query().trim())?.rates != null) void freshRates();
  });

  return computed<Row[]>(() => {
    indexed();
    ratesChanged();
    const text = query().trim();
    if (!text) return [];
    const late = files().text === text ? files().rows : [];
    if (isPath(text) || withinOf(text) !== null) return late;
    const found = Search.find(text, LIMIT - FILES).map((hit): Row => {
      const mine = hit.kind === "command" ? thingOf(hit.id) : undefined;
      const kind = hit.id === FILES_PAGE || hit.id === SUMS_PAGE ? "place" : isSetting(hit.id) ? "setting" : chainOf(hit.id) ? "chain" : (mine?.kind ?? (hit.kind as Row["kind"]));
      const system = kind === "system";
      return { id: hit.id, kind, title: hit.title, value: system ? hit.id : (mine?.value ?? hit.path), page: system ? hit.path || undefined : undefined, via: hit.via && !(kind === "setting" && PLAIN.includes(hit.via)) ? hit.via : undefined };
    });
    // 起过别名的应用和文件有两条，留靠前的
    const once = [...kept(found).filter((row) => searches(sourceOf(row))), ...late].filter((row, i, all) => all.findIndex((one) => one.id === row.id) === i);
    const parts = once.filter((row) => row.page).slice(PARTS);
    return [...spotted(text), ...arrange(once.filter((row) => !parts.includes(row)), first)];
  });
}
