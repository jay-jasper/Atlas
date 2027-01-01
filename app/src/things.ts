// 工具命令以外、用户另外配过的：应用、系统设置、文件、文件夹、Atlas 的设置、别的应用的菜单栏图标。能有快捷键、别名，能放上首页。
// 命令的快捷键跟着工具存，连着做的跟着它自己存，都不在这里。
import { signal, Storage } from "nsh";

export type ThingKind = "app" | "system" | "file" | "folder" | "setting" | "place" | "tray";
export interface Thing {
  id: string;
  kind: ThingKind;
  title: string;
  /** 在电脑上的位置，系统设置是打开它的地址，Atlas 的设置是空的。 */
  value: string;
  hotkey?: string;
}

const KEY = "things";
const KINDS: readonly string[] = ["app", "system", "file", "folder", "setting", "place", "tray"] satisfies ThingKind[];
const all = signal<Record<string, Thing>>({});
export const things = () => Object.values(all());
export const thingOf = (id: string): Thing | undefined => (Object.hasOwn(all(), id) ? all()[id] : undefined);
export const canKeep = (kind: string): kind is ThingKind => KINDS.includes(kind);

function save(next: Record<string, Thing>): void {
  all.set(next);
  void Storage.setItem(KEY, JSON.stringify(next));
}
/** 记住它，才能给它配东西。已经有的不动。 */
export function keepThing({ id, kind, title, value }: { id: string; kind: string; title: string; value: string }): void {
  if (canKeep(kind) && !thingOf(id)) save({ ...all(), [id]: { id, kind, title, value } });
}
export function setThingKey(id: string, hotkey: string): void {
  const thing = thingOf(id);
  if (!thing) return;
  const { hotkey: _, ...rest } = thing;
  save({ ...all(), [id]: { ...rest, ...(hotkey && { hotkey }) } });
}
export const dropThing = (id: string) => save(Object.fromEntries(Object.entries(all()).filter(([one]) => one !== id)));

/** 存着的可能是坏的，对的才留下。 */
export const checkedThings = (raw: unknown): Record<string, Thing> =>
  Object.fromEntries(
    Object.entries((typeof raw === "object" && raw) || {}).filter(([id, one]) => {
      const it = one as Partial<Thing> | null;
      return it?.id === id && canKeep(String(it.kind)) && typeof it.title === "string" && typeof it.value === "string" && (it.hotkey === undefined || typeof it.hotkey === "string");
    }),
  ) as Record<string, Thing>;
export async function loadThings(): Promise<void> {
  try {
    all.set(checkedThings(JSON.parse((await Storage.getItem(KEY)) ?? "{}")));
  } catch (error) {
    console.warn(String(error)); // 坏了就当没配过
  }
}
