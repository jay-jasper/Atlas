import { ask, colors, files, handleBack, List, openCommand, program, type Running, say, searchText, setSearchText, toast, tool } from "atlas-sdk";
import { cleanup, signal, Text, View } from "nsh";
import { sizeText } from "../shared/units";
import { Room } from "./Desk";

interface Row {
  name: string;
  size: number;
  folder: boolean;
}
interface State {
  path: string;
  size: number;
  /** 不到 1 MB 的文件加起来。 */
  small: number;
  rows: Row[];
  files: number;
  done: boolean;
  blocked: number;
  top: boolean;
}
interface Message extends Partial<State> {
  disk?: { all: number; free: number };
  trashed?: string;
  problem?: string;
}
function Show(props: { path?: string }) {
  const state = signal<State | null>(null);
  const disk = signal<{ all: number; free: number } | null>(null);
  let helper: Running | undefined;
  let gone = false;
  const start = async () => {
    const one = await program.start<Message>("diskuse", ["stay"], {
      message(m) {
        if (m.problem) toast(m.problem, true);
        else if (m.trashed) toast(say(`“${m.trashed}”进了废纸篓，清空后才腾出空间`, `“${m.trashed}” is in the Trash. Empty it to free the space`));
        else if (m.disk) disk.set(m.disk);
        else state.set(m as State);
      },
      end() {},
    });
    if (gone) return void one.stop();
    helper = one;
    await one.send({ scan: props.path ?? "/" });
  };
  void start();
  cleanup(() => { gone = true; void helper?.stop(); handleBack(undefined); });
  const into = (r: Row) => { setSearchText(""); void helper?.send({ into: r.name }); };
  handleBack(() => {
    if (!state() || state()!.top) return false;
    setSearchText("");
    void helper?.send({ up: true });
    return true;
  });
  /** 正看着哪个文件夹，就在哪个里找；还在最外面就让用户再选。 */
  const find = (id: string) => openCommand("desk", { id, ...(state() && !state()!.top ? { files: [state()!.path] } : {}) });
  const most = () => state()?.rows[0]?.size ?? 1;
  return (
    <List
      items={(state()?.rows ?? []).filter((r) => r.name.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={!state()}
      id={(r) => r.name}
      title={(r) => r.name}
      detail={(r) => sizeText(r.size)}
      icon={(r) => (
        <View style={{ width: 56, height: 8, borderRadius: 4, backgroundColor: colors().fill }}>
          <View style={{ width: Math.max(2, (56 * r.size) / Math.max(most(), 1)), height: 8, borderRadius: 4, backgroundColor: colors().sub }} />
        </View>
      )}
      selectFirst={searchText() !== ""}
      placeholder={state()?.path ?? ""}
      header={
        <View style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 2 }}>
          <Text style={{ fontSize: 13, color: colors().text, numberOfLines: 1 }}>{state() ? `${state()!.path}  ${sizeText(state()!.size)}` : ""}</Text>
          <Text style={{ fontSize: 12, color: colors().sub }}>
            {[
              state() ? (state()!.done ? say(`共 ${state()!.files.toLocaleString()} 个文件`, `${state()!.files.toLocaleString()} files`) : say(`正在扫，已看过 ${state()!.files.toLocaleString()} 个文件`, `Scanning, ${state()!.files.toLocaleString()} files so far`)) : "",
              disk() ? say(`磁盘还剩 ${sizeText(disk()!.free)}`, `${sizeText(disk()!.free)} free on disk`) : "",
              state()?.small ? say(`这里的小文件加起来 ${sizeText(state()!.small)}`, `small files here add up to ${sizeText(state()!.small)}`) : "",
            ].filter(Boolean).join(say("，", ", "))}
          </Text>
        </View>
      }
      status={state()?.blocked ? say(`${state()!.blocked} 个文件夹没有权限读，没算进来`, `${state()!.blocked} folders couldn’t be read and aren’t counted`) : ""}
      empty={state() ? say("这里没有大的东西", "Nothing large here") : ""}
      actions={(r) => [
        ...(r.folder ? [{ title: say("进去看", "Look inside"), run: () => into(r) }] : []),
        { title: say("在访达里显示", "Show in Finder"), run: () => helper?.send({ reveal: r.name }) },
        {
          title: say("移到废纸篓", "Move to Trash"), shortcut: "mod+backspace",
          run: async () => { if ((await ask(say(`把“${r.name}”（${sizeText(r.size)}）移到废纸篓？`, `Move “${r.name}” (${sizeText(r.size)}) to the Trash?`), [say("移到废纸篓", "Move to Trash"), say("取消", "Cancel")])) === 0) await helper?.send({ trash: r.name }); },
        },
      ]}
      always={[
        { title: say("找重复的文件", "Find duplicate files"), run: () => find("twins") },
        { title: say("看很久没动的大文件", "See large untouched files"), run: () => find("old") },
        { title: say("只看一个文件夹", "Scan one folder"), shortcut: "mod+o", run: async () => { const [path] = await files.pick({ folders: true, files: false }); if (path) await helper?.send({ scan: path }); } },
        ...(state()?.blocked ? [{ title: say("让 Atlas 能读全部文件", "Let Atlas read every folder"), run: () => helper?.send({ privacy: true }) }] : []),
      ]}
    />
  );
}
tool({
  show: { view: (input) => <Show path={(input as { files?: string[] }).files?.[0]} /> },
  desk: { window: { title: () => say("占地方的文件", "Files taking up space"), width: 940, height: 680, minWidth: 780, minHeight: 480, view: (input) => <Room at={input.id} path={(input as { files?: string[] }).files?.[0]} /> } },
  old: { run: (input) => openCommand("desk", { ...input, id: "old" }) },
});
