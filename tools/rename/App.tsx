import { Choices, Field, type FileInfo, files, perform, say, TextField, toast, Toggle, tool } from "atlas-sdk";
import { computed, signal, View } from "nsh";
import { Files } from "../shared/files";
import { rename, type Renamed, type Rule } from "./names";

async function undo(): Promise<void> {
  const count = await files.undoRename();
  toast(say(`已恢复 ${count} 个文件的原名称`, `Restored the original names of ${count} ${count === 1 ? "file" : "files"}`));
}
/** 照片用拍摄那天，别的用创建的时刻，按当地时间算是哪天。 */
function day({ taken, made, changed }: FileInfo): string {
  if (taken) return taken;
  const d = new Date(made || changed || Date.now());
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}
function Names(props: { given?: string[] }) {
  const rule = signal<Rule>({ find: "", regex: false, to: "", letters: "same", start: 1, whole: false });
  const paths = signal<string[]>([]);
  const dates = signal<Record<string, string>>({});
  const change = (next: Partial<Rule>) => rule.set({ ...rule(), ...next });
  const next = computed<{ list: Renamed[]; error: string }>(() => {
    try {
      return { list: rename(paths().map((path) => ({ path, date: dates()[path] ?? "" })), rule()), error: "" };
    } catch (error) {
      return { list: [], error: say(`正则表达式无效：${(error as Error).message}`, `Invalid regular expression: ${(error as Error).message}`) };
    }
  });
  const problems = { taken: say("与其他文件重名", "same as another file"), bad: say("名称无效", "not a valid name"), long: say("太长", "too long"), same: "" };
  const about = (path: string) => {
    const one = next().list.find((r) => r.path === path);
    if (!one) return { text: "" };
    return one.problem === "same" ? { text: say("不变", "unchanged") } : { text: one.problem ? `${one.name}  ${problems[one.problem]}` : one.name, wrong: one.problem !== undefined };
  };
  const wrong = () => next().list.filter((r) => r.problem && r.problem !== "same").length;
  const changed = () => next().list.filter((r) => !r.problem);
  return (
    <Files
      given={props.given}
      title={say("批量改名", "Batch rename")}
      folders
      ordered
      hint={say("将文件拖到这里，或先在访达中选中再打开", "Drop files here, or select them in Finder first")}
      about={about}
      all={async (given) => {
        const chosen = changed();
        const places = await files.rename(chosen.map((one) => ({ from: one.path, name: one.name })));
        const now = new Map(chosen.map((one, n) => [one.path, { out: places[n]!, note: one.name }]));
        return given.map((path) => now.get(path) ?? { note: say("未更改", "Unchanged") });
      }}
      onFiles={(given) => {
        paths.set(given);
        const fresh = given.filter((f) => !dates()[f]);
        if (fresh.length) void perform(async () => {
          const all = await files.info(fresh, { taken: true });
          dates.set({ ...dates(), ...Object.fromEntries(fresh.map((f, i) => [f, day(all[i]!)])) });
        });
      }}
      go={() => (changed().length ? say(`重新命名 ${changed().length} 个`, `Rename ${changed().length}`) : say("重新命名", "Rename"))}
      problem={() => next().error || (wrong() ? say("请先修正标红的名称", "Fix the names marked in red first") : changed().length ? "" : say("名称没有变化", "No names have changed"))}
      more={() => [{ title: say("撤销上次批量改名", "Undo the last rename"), shortcut: "mod+shift+z", run: undo }]}
    >
      <View style={{ flexDirection: "row", gap: 16 }}>
        <View style={{ flex: 1 }}><TextField testID="find" label={say("查找，留空表示整个名称", "Find. Leave empty for the whole name")} value={rule().find} onChange={(find) => change({ find })} note={next().error} /></View>
        <View style={{ flex: 1 }}><TextField testID="to" label={say("替换为", "Replace with")} value={rule().to} onChange={(to) => change({ to })} placeholder={say("{日期} {序号} {名字}", "{date} {n} {name}")} /></View>
      </View>
      <View style={{ flexDirection: "row", gap: 16 }}>
        <Field label={say("大小写", "Case")}>
          <Choices label={say("大小写", "Case")} value={rule().letters} options={[{ value: "same", title: say("不变", "Unchanged") }, { value: "lower", title: say("全部小写", "lowercase") }, { value: "upper", title: say("全部大写", "UPPERCASE") }, { value: "title", title: say("每个词首字母大写", "Title Case") }]} onChange={(letters) => change({ letters })} />
        </Field>
        <View style={{ width: 110 }}><TextField label={say("起始序号", "Start numbering at")} value={String(rule().start)} onChange={(v) => change({ start: Math.max(0, Math.floor(Number(v)) || 0) })} /></View>
      </View>
      <Toggle label={say("使用正则表达式查找", "Find with a regular expression")} value={rule().regex} onChange={(regex) => change({ regex })} />
      <Toggle label={say("同时更改扩展名", "Change the extension too")} value={rule().whole} onChange={(whole) => change({ whole })} />
    </Files>
  );
}
tool({ names: { view: ({ files }) => <Names given={files} /> }, undo: { run: undo } });
