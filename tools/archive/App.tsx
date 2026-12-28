import { Button, Choices, closePanel, colors, Field, Form, List, program, say, searchText, selection, setChrome, TextField, toast, tool, working, files as dialogs } from "atlas-sdk";
import { effect, signal, Text } from "nsh";
import { Files, type Made, nameOf, reveal, run } from "../shared/files";
import { saved } from "../shared/saved";
import { sizeText } from "../shared/units";

interface Entry {
  name: string;
  size: number;
  folder: boolean;
  locked: boolean;
  time: number;
}
const TYPES = ["zip", "zipx", "rar", "7z", "tar", "gz", "tgz", "bz2", "tbz", "xz", "txz", "zst", "001", "r00", "cbz", "cbr", "jar", "iso", "cpio", "xar"];
const isArchive = (path: string) => TYPES.includes(path.split(".").at(-1)!.toLowerCase());

/** 要密码时程序只回答 `password`。 */
const LOCKED = "password";
async function extract(files: string[], password = "", only: string[] = []): Promise<Made[]> {
  const job = run("archive", { files, password, only }, { step: () => {} });
  return working(say(`正在解压 ${files.length > 1 ? `${files.length} 个` : nameOf(files[0]!)}`, `Extracting ${files.length > 1 ? `${files.length} archives` : nameOf(files[0]!)}`), job.done, job.stop);
}
async function finish(made: Made[]): Promise<void> {
  const failed = made.filter((m) => m.failed);
  const outs = made.flatMap((m) => (m.out ? [m.out] : []));
  if (outs.length) await reveal("archive", outs);
  if (!failed.length) return toast(say(`已解压 ${outs.length === 1 ? nameOf(outs[0]!) : `${outs.length} 个`}`, `Extracted ${outs.length === 1 ? nameOf(outs[0]!) : `${outs.length} archives`}`));
  const first = failed[0]!;
  toast(first.failed === LOCKED ? say(`${nameOf(first.file)} 要密码，用“看压缩包里面”打开它`, `${nameOf(first.file)} needs a password. Open it with “Look inside an archive”`) : `${nameOf(first.file)}：${first.failed}`, true);
}

function Look(props: { given?: string[] }) {
  const file = signal(props.given?.find(isArchive) ?? "");
  const entries = signal<Entry[] | null>(null);
  const problem = signal("");
  const asking = signal<{ only: string[] } | null>(null);
  const password = signal("");
  const load = async (path: string) => {
    file.set(path);
    entries.set(null);
    problem.set("");
    try {
      entries.set(await program.json<Entry[]>("archive", ["list", path], { seconds: 120 }));
    } catch (error) {
      problem.set((error as Error).message);
      entries.set([]);
    }
  };
  const pick = async () => {
    const [path] = await dialogs.pick({ types: TYPES });
    if (path) await load(path);
  };
  if (file()) void load(file());
  else void selection.read().catch(() => ({ files: [] as string[] })).then(({ files }) => {
    const found = files?.find(isArchive);
    if (found) return load(found);
    problem.set(say("在访达里选中一个压缩包再打开，或者按 ⌘O 挑一个", "Select an archive in Finder first, or press ⌘O to choose one"));
    entries.set([]);
  });
  const go = async (only: string[]) => {
    const made = await extract([file()], password(), only);
    if (made[0]?.failed === LOCKED) {
      if (password()) toast(say("密码不对", "Wrong password"), true);
      return asking.set({ only });
    }
    asking.set(null);
    await finish(made);
  };
  return (
    <If when={asking()} else={
      <List
        items={(entries() ?? []).filter((e) => e.name.toLowerCase().includes(searchText().trim().toLowerCase()))}
        loading={entries() === null}
        id={(e) => e.name}
        title={(e) => e.name}
        detail={(e) => [e.folder ? "" : sizeText(e.size), e.locked ? say("加密", "locked") : ""].filter(Boolean).join("  ")}
        text={(e) => e.name}
        selectFirst={searchText() !== ""}
        placeholder={say("在里面找文件", "Find a file inside")}
        status={file() ? `${nameOf(file())}  ${say(`${entries()?.length ?? 0} 项，解开 ${sizeText((entries() ?? []).reduce((sum, e) => sum + e.size, 0))}`, `${entries()?.length ?? 0} items, ${sizeText((entries() ?? []).reduce((sum, e) => sum + e.size, 0))} extracted`)}` : ""}
        empty={entries() === null ? "" : problem() || say("没有找到", "Nothing found")}
        actions={(e) => [{ title: say("只解压这个", "Extract only this"), run: () => go([e.name]) }]}
        always={[
          ...(entries()?.length ? [{ title: say("全部解压", "Extract everything"), shortcut: "mod+enter", run: () => go([]) }] : []),
          { title: say("打开别的压缩包", "Open another archive"), shortcut: "mod+o", run: pick },
        ]}
      />
    }>
      {(now) => <Password file={nameOf(file())} value={password()} onChange={(v) => password.set(v)} go={() => go(now().only)} back={() => asking.set(null)} />}
    </If>
  );
}
function Password(props: { file: string; value: string; onChange: (v: string) => void; go: () => unknown; back: () => void }) {
  effect(() => setChrome({ search: false, title: props.file, actions: [{ title: say("解压", "Extract"), shortcut: "mod+enter", run: props.go }, { title: say("返回", "Back"), run: props.back }] }));
  return (
    <Form>
      <Text style={{ fontSize: 13, color: colors().text }}>{say("这个压缩包有密码", "This archive has a password")}</Text>
      <TextField label={say("密码", "Password")} value={props.value} onChange={props.onChange} autoFocus />
      <Button title={say("解压", "Extract")} onPress={() => void props.go()} />
    </Form>
  );
}

const kind = saved<"zip" | "7z" | "tar.gz">("kind", "zip");
function Pack(props: { given?: string[] }) {
  const password = signal("");
  return (
    <Files
      program="archive"
      given={props.given}
      title={say("打包", "Make an archive")}
      folders
      hint={say("把文件和文件夹拖进来，或者先在访达里选好再打开", "Drop files and folders here, or select them in Finder first")}
      go={(n) => say(`打包 ${n} 项`, `Archive ${n} ${n === 1 ? "item" : "items"}`)}
      options={() => ({ kind: kind(), password: kind() === "zip" ? password() : "" })}
    >
      <Field label={say("格式", "Format")}>
        <Choices label={say("格式", "Format")} value={kind()} options={[{ value: "zip", title: say("zip，谁都能打开", "zip, opens anywhere") }, { value: "7z", title: say("7z，更小", "7z, smaller") }, { value: "tar.gz", title: "tar.gz" }]} onChange={(v) => void kind.set(v)} />
      </Field>
      <If when={kind() === "zip"}>
        <TextField label={say("密码，可以不填", "Password, optional")} value={password()} onChange={(v) => password.set(v)} note={say("Windows 自带的解压打不开这种加密，对方要用 7-Zip 之类的软件", "Windows’ built-in extractor can’t open this encryption. The other person needs an app like 7-Zip")} />
      </If>
    </Files>
  );
}
tool({
  look: { view: ({ files }) => <Look given={files} /> },
  extract: {
    async run() {
      const { files = [] } = await selection.read();
      const archives = files.filter(isArchive);
      if (!archives.length) return toast(say("先在访达里选中压缩包", "Select an archive in Finder first"), true);
      closePanel();
      await finish(await extract(archives));
    },
  },
  pack: { view: ({ files }) => <Pack given={files} /> },
});
