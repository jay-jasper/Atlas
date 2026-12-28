// 处理文件的工具都用的界面：文件从访达里选中的来，也能拖进来或者按按钮挑；下面是选项，做完列出每个的结果。
import { Button, colors, files as dialogs, look, program, type Running, say, selection, setChrome, type Action } from "atlas-sdk";
import { cleanup, effect, type JSX, Scroll, signal, Text, View } from "nsh";

export interface Made {
  file: string;
  out?: string;
  note?: string;
  size?: number;
  failed?: string;
}
export const nameOf = (path: string) => path.replace(/\/+$/, "").split("/").at(-1)!;
export const pathOf = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\/[^/]*/, ""));
const fits = (path: string, types?: string[]) => !types || types.includes(path.split(".").at(-1)!.toLowerCase());

/** 开着的一件活。`stop` 会让程序删掉半成品。 */
export function run(name: string, input: Record<string, unknown>, on: { step: (at: number, text: string) => void }): { done: Promise<Made[]>; stop: () => void } {
  let running: Running | undefined;
  let stopped = false;
  let cancel = () => {};
  const done = new Promise<Made[]>((resolve, reject) => {
    cancel = () => reject(new Error(say("已取消", "Canceled")));
    program.start<{ at?: number; text?: string; done?: Made[] }>(name, ["work"], {
      message: (m) => (m.done ? resolve(m.done) : on.step(m.at ?? 0, m.text ?? "")),
      end: ({ err }) => reject(new Error(err.trim() || say("没有做完", "It didn’t finish"))),
    }).then((one) => {
      running = one;
      if (stopped) void one.stop();
      else void one.send(input);
    }, reject);
  });
  return { done, stop: () => { stopped = true; void running?.stop(); cancel(); } };
}
/** 在访达里显示。每个文件工具的程序都带着。 */
export const reveal = (name: string, paths: string[]) => program.json(name, ["reveal", ...paths]);

export interface FilesProps {
  /** 本地程序的名字。 */
  program: string;
  title: string;
  /** 能处理哪些扩展名。不写就都行。 */
  types?: string[];
  folders?: boolean;
  /** 还没有文件时写什么。 */
  hint: string;
  /** 按钮上写什么。 */
  go: (count: number) => string;
  /** 现在能不能开始，不能就说为什么。 */
  problem?: (files: string[]) => string;
  options?: (files: string[]) => Record<string, unknown>;
  /** 选项的界面。 */
  children?: JSX.Element | JSX.Element[];
  /** 从别处交来的文件。没有就看访达里选中的。 */
  given?: string[];
  /** 文件名右边写什么，例如改完叫什么。`wrong` 是有问题。 */
  about?: (path: string) => { text: string; wrong?: boolean };
  /** 文件变了。 */
  onFiles?: (files: string[]) => void;
  /** 先后有关系，能上下挪。 */
  ordered?: boolean;
  more?: () => Action[];
}

export function Files(props: FilesProps) {
  const files = signal<string[]>([]);
  const over = signal(false);
  const busy = signal<{ at: number; text: string } | null>(null);
  let began = 0;
  /** 大约还要多久。刚开始算不准，先不写。 */
  const left = () => {
    const spent = (Date.now() - began) / 1000;
    if (!busy() || spent < 3 || busy()!.at < 0.02) return "";
    const seconds = Math.ceil((spent * (1 - busy()!.at)) / busy()!.at);
    return seconds < 60 ? say(`大约还要 ${seconds} 秒`, `About ${seconds} s left`) : say(`大约还要 ${Math.ceil(seconds / 60)} 分钟`, `About ${Math.ceil(seconds / 60)} min left`);
  };
  const made = signal<Made[]>([]);
  const failed = signal("");
  let stop: (() => void) | undefined;
  cleanup(() => stop?.());

  const add = (paths: string[]) => {
    const good = paths.map((p) => p.replace(/\/$/, "")).filter((p) => fits(p, props.types) || (props.folders && !/\.[^/.]{1,5}$/.test(p)));
    if (!good.length) return void (paths.length && failed.set(say("这种文件处理不了", "This kind of file isn’t supported")));
    failed.set("");
    made.set([]);
    files.set([...new Set([...files(), ...good])]);
    props.onFiles?.(files());
  };
  const set = (next: string[]) => {
    files.set(next);
    props.onFiles?.(next);
  };
  if (props.given?.length) add(props.given);
  else void selection.read().then(({ files: found }) => found?.length && add(found.filter((p) => props.folders || fits(p, props.types))), () => {});

  const pick = async () => add(await dialogs.pick({ types: props.types, many: true, folders: props.folders }));
  const go = async () => {
    const why = files().length ? props.problem?.(files()) : props.hint;
    if (busy() || why) return void failed.set(why ?? "");
    failed.set("");
    made.set([]);
    began = Date.now();
    busy.set({ at: 0, text: "" });
    const job = run(props.program, { ...props.options?.(files()), files: files() }, { step: (at, text) => busy.set({ at, text }) });
    stop = job.stop;
    try {
      made.set(await job.done);
    } catch (error) {
      failed.set((error as Error).message);
    }
    stop = undefined;
    busy.set(null);
  };
  const outs = () => made().flatMap((m) => (m.out ? [m.out] : []));
  effect(() =>
    setChrome({
      search: false, title: props.title, unsaved: busy() !== null,
      status: busy() ? `${Math.floor(busy()!.at * 100)}%` : files().length ? say(`${files().length} 个文件`, `${files().length} files`) : "",
      actions: busy()
        ? [{ title: say("取消", "Cancel"), shortcut: "mod+.", run: () => stop?.() }]
        : [
            ...(files().length ? [{ title: props.go(files().length), shortcut: "mod+enter", run: go }] : []),
            ...(outs().length ? [{ title: say("在访达里显示", "Show in Finder"), shortcut: "mod+shift+f", run: () => reveal(props.program, outs()) }] : []),
            { title: say("选文件", "Choose files"), shortcut: "mod+o", run: pick },
            ...(files().length ? [{ title: say("清空", "Clear"), run: () => { set([]); made.set([]); } }] : []),
            ...(props.more?.() ?? []),
          ],
    }),
  );
  const resultOf = (path: string) => made().find((m) => m.file === path);
  const move = (path: string, by: number) => {
    const at = files().indexOf(path);
    const next = files().filter((p) => p !== path);
    next.splice(Math.max(0, at + by), 0, path);
    set(next);
  };
  const Small = (one: { label: string; text: string; onPress: () => void }) => (
    <View role="button" accessibilityLabel={one.label} onPress={one.onPress} style={{ width: 24, height: 24, alignItems: "center", justifyContent: "center", borderRadius: 6 }} hoverStyle={{ backgroundColor: colors().selected }}>
      <Text style={{ fontSize: 13, color: colors().sub }}>{one.text}</Text>
    </View>
  );
  return (
    <View
      style={{ flex: 1 }}
      onFileDragEnter={() => over.set(true)}
      onFileDragLeave={() => over.set(false)}
      onFileDrop={({ uris }) => {
        over.set(false);
        add(uris.map(pathOf));
      }}
    >
      <Scroll style={{ flex: 1 }}>
        <View style={{ padding: 20, gap: 16 }}>
          <If when={files().length} else={
            <View style={{ height: 120, borderRadius: 12, alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: over() ? colors().selected : colors().land }}>
              <Text style={{ fontSize: 13, color: colors().sub }}>{props.hint}</Text>
              <Button title={say("选文件", "Choose files")} onPress={() => void pick()} />
            </View>
          }>
            <View style={{ borderRadius: 10, paddingVertical: 4, backgroundColor: over() ? colors().selected : colors().land }}>
              <Each of={files()}>
                {(path) => (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 32, paddingHorizontal: 12 }}>
                    <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, color: colors().text }}>{nameOf(path())}</Text>
                    <Text style={{ fontSize: 12, maxWidth: "60%", numberOfLines: 1, color: resultOf(path())?.failed || (!made().length && props.about?.(path()).wrong) ? (look().dark ? "#ff8a80" : "#b3261e") : colors().sub }}>{resultOf(path())?.failed ?? resultOf(path())?.note ?? props.about?.(path()).text ?? ""}</Text>
                    <If when={!busy() && !made().length}>
                      <View style={{ flexDirection: "row" }}>
                        <If when={props.ordered && files().length > 1}>
                          <View style={{ flexDirection: "row" }}>
                            <Small label={say("往上挪", "Move up")} text="↑" onPress={() => move(path(), -1)} />
                            <Small label={say("往下挪", "Move down")} text="↓" onPress={() => move(path(), 1)} />
                          </View>
                        </If>
                        <Small label={say(`不要 ${nameOf(path())}`, `Remove ${nameOf(path())}`)} text="×" onPress={() => set(files().filter((p) => p !== path()))} />
                      </View>
                    </If>
                  </View>
                )}
              </Each>
            </View>
          </If>
          {props.children}
          <If when={failed()}><Text accessibilityLiveRegion="polite" style={{ fontSize: 13, color: colors().text }}>{failed()}</Text></If>
          <If when={busy()} else={
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button title={props.go(files().length)} onPress={() => void go()} />
              <If when={outs().length}><Button title={say("在访达里显示", "Show in Finder")} onPress={() => void reveal(props.program, outs())} /></If>
            </View>
          }>
            {(now) => (
              <View style={{ gap: 6 }}>
                <View role="progressbar" accessibilityLabel={props.title} accessibilityValue={{ now: Math.floor(now().at * 100), min: 0, max: 100 }} style={{ height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: colors().selected }}>
                  <View style={{ height: 6, width: `${now().at * 100}%`, backgroundColor: colors().text }} />
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <Text style={{ flex: 1, numberOfLines: 1, fontSize: 12, color: colors().sub }}>{[now().text, left()].filter(Boolean).join("  ")}</Text>
                  <Button title={say("取消", "Cancel")} onPress={() => stop?.()} />
                </View>
              </View>
            )}
          </If>
        </View>
      </Scroll>
    </View>
  );
}
