import { ask, closePanel, List, program, type Running, say, searchText, setting, toast, tool, working } from "atlas-sdk";
import { saved } from "../shared/saved";

interface Place {
  app: string;
  name: string;
  title: string;
  screen: string;
  frame: number[];
}
interface Space {
  id: string;
  at: number;
  windows: Place[];
}
const spaces = saved<Space[]>("spaces", []);
/** 每种显示器组合最后的样子，自动记。 */
const auto = saved<Record<string, Place[]>>("auto", {});
let helper: Running | undefined;

const names = (space: Space) => [...new Set(space.windows.map((w) => w.name))];
const titleOf = (space: Space) => names(space).slice(0, 4).join(say("、", ", ")) + (names(space).length > 4 ? "…" : "");
const when = (at: number) => new Date(at).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

async function save(replace?: string): Promise<void> {
  const { windows } = await program.json<{ windows: Place[] }>("workspace", ["save"], { seconds: 15 });
  if (!windows.length) return toast(say("现在没有打开的窗口", "No windows are open"), true);
  await spaces.ready;
  const space = { id: replace ?? crypto.randomUUID(), at: Date.now(), windows };
  await spaces.set(replace ? spaces().map((s) => (s.id === replace ? space : s)) : [space, ...spaces()]);
  toast(say(`记住了 ${windows.length} 个窗口`, `Remembered ${windows.length} windows`));
}
async function restore(space: Space): Promise<void> {
  closePanel();
  const done = await working(say("正在还原窗口", "Restoring windows"), program.json<{ name: string; title?: string; why?: string }[]>("workspace", ["restore"], { input: JSON.stringify(space.windows), seconds: 90 }));
  const failed = done.filter((d) => d.why);
  if (!failed.length) return toast(say(`${done.length} 个窗口都回来了`, `All ${done.length} windows are back`));
  toast(say(`${done.length - failed.length} 个回来了。`, `${done.length - failed.length} are back. `) + failed.slice(0, 3).map((f) => `${f.name}${f.title ? ` ${f.title.slice(0, 20)}` : ""}：${f.why}`).join(say("；", "; ")), true);
}
function Spaces() {
  return (
    <List<Space>
      items={spaces().filter((s) => names(s).join(" ").toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(s) => s.id}
      title={titleOf}
      detail={(s) => say(`${s.windows.length} 个窗口，${when(s.at)}`, `${s.windows.length} windows, ${when(s.at)}`)}
      selectFirst={searchText() !== ""}
      placeholder={say("找一个工作区", "Find a workspace")}
      empty={say("还没有工作区。摆好窗口，按 ⌘N 记下来", "No workspaces yet. Arrange your windows and press ⌘N to remember them")}
      actions={(s) => [
        { title: say("还原", "Restore"), run: () => restore(s) },
        { title: say("换成现在的窗口", "Replace with the current windows"), run: () => save(s.id) },
        { title: say("删掉", "Delete"), shortcut: "mod+backspace", run: async () => { if ((await ask(say(`删掉“${titleOf(s)}”？`, `Delete “${titleOf(s)}”?`), [say("删掉", "Delete"), say("取消", "Cancel")])) === 0) await spaces.set(spaces().filter((x) => x.id !== s.id)); } },
      ]}
      always={[{ title: say("记住现在的窗口", "Save the current windows"), shortcut: "mod+n", run: () => save() }]}
    />
  );
}
tool({ list: { view: () => <Spaces /> }, save: { run: () => save() } }, () => {
  if (setting<boolean>("auto") === false) return;
  void auto.ready.then(async () => {
    helper = await program.start<{ displays?: string; windows?: Place[]; changed?: string; restored?: number }>("workspace", ["stay"], {
      keep: true,
      message(m) {
        if (m.displays && m.windows) void auto.set({ ...auto(), [m.displays]: m.windows });
        const last = m.changed && auto()[m.changed];
        if (last) void helper?.send({ restore: last });
        if (m.restored) toast(say(`显示器变了，${m.restored} 个窗口回到原来的位置`, `Displays changed. ${m.restored} windows are back in place`));
      },
    });
  });
});
