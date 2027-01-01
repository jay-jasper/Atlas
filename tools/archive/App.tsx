import { activity, archive, AtlasError, Button, Choices, closePanel, colors, Field, Form, List, openCommand, type Packed, say, searchText, selection, setChrome, TextField, toast, tool, working, files as dialogs } from "atlas-sdk";
import { effect, signal, Text } from "nsh";
import { each, Files, type Made, nameOf } from "../shared/files";
import { saved } from "../shared/saved";
import { sizeText } from "../shared/units";
import { done, keepBar, paint, rest } from "../shared/fileBar";

const TYPES = ["zip", "zipx", "rar", "7z", "tar", "gz", "tgz", "bz2", "tbz", "xz", "txz", "zst", "001", "r00", "cbz", "cbr", "jar", "iso", "cpio", "xar"];
const isArchive = (path: string) => TYPES.includes(path.split(".").at(-1)!.toLowerCase());

/** 要密码、密码不对时，`failed` 写这个。 */
const LOCKED = "password";
/** 做得比这久，就让别处也看得到进度；做完时 Atlas 也还认得是用户叫它做的，能在访达里显示。 */
const LONG = 20_000;
async function watched<T>(id: string, title: string, start: (step: (at: number) => void) => { done: Promise<T>; stop: () => void }): Promise<T> {
  let progress = 0;
  let long = false;
  const show = () => activity.set({ id, title, progress });
  paint(title, 0);
  const job = start((at) => { progress = at; paint(title, at); if (long) show(); });
  const timer = setTimeout(() => { long = true; show(); }, LONG);
  try {
    return await working(title, job.done, job.stop);
  } finally {
    clearTimeout(timer);
    rest();
    if (long) activity.end(id);
  }
}
async function extract(files: string[], password = "", only: string[] = []): Promise<Made[]> {
  const title = say(`正在解压 ${files.length > 1 ? `${files.length} 个压缩包` : nameOf(files[0]!)}`, `Extracting ${files.length > 1 ? `${files.length} archives` : nameOf(files[0]!)}`);
  return watched("extract", title, (step) => each(files, async (file, onStop, onProgress) => {
    const going = archive.unpack(file, { password, only, onProgress });
    onStop(going.stop);
    try {
      return { out: (await going).path };
    } catch (error) {
      if (error instanceof AtlasError && error.detail === LOCKED) return { failed: LOCKED };
      throw error;
    }
  }, step));
}
async function finish(made: Made[]): Promise<void> {
  const failed = made.filter((m) => m.failed);
  const outs = made.flatMap((m) => (m.out ? [m.out] : []));
  done(!failed.length);
  if (outs.length) await dialogs.reveal(outs).catch(() => {}); // 解得太久、用户早就去忙别的，就不弹出来
  if (!failed.length) return toast(say(`已解压 ${outs.length === 1 ? nameOf(outs[0]!) : `${outs.length} 个压缩包`}`, `Extracted ${outs.length === 1 ? nameOf(outs[0]!) : `${outs.length} archives`}`));
  const first = failed[0]!;
  toast(first.failed === LOCKED ? say(`${nameOf(first.file)} 需要密码，请用“查看压缩包内容”打开`, `${nameOf(first.file)} needs a password. Open it with “Look inside an archive”.`) : say(`${nameOf(first.file)}：${first.failed}`, `${nameOf(first.file)}: ${first.failed}`), true);
}
/** 拖到菜单栏图标上的：全是压缩包就解开，不然打成一个包，格式用上次选的。 */
async function take(files: string[]): Promise<void> {
  if (files.every(isArchive)) {
    const made = await extract(files);
    // 只有一个又要密码，直接打开它，省得再找一遍
    if (made.length === 1 && made[0]!.failed === LOCKED) return openCommand("look", { files });
    return finish(made);
  }
  await kind.ready;
  const title = files.length > 1 ? say(`正在打包 ${files.length} 项`, `Archiving ${files.length} items`) : say(`正在打包 ${nameOf(files[0]!)}`, `Archiving ${nameOf(files[0]!)}`);
  let stopped = false;
  const made = await watched("pack", title, (onProgress) => {
    const job = archive.pack(files, { kind: kind(), onProgress });
    return { done: job.catch((error: unknown) => { throw stopped ? new Error(say("已取消", "Canceled")) : error; }), stop: () => { stopped = true; job.stop(); } };
  });
  done(true);
  await dialogs.reveal(made.path).catch(() => {});
  toast(say(`已打包为 ${nameOf(made.path)}`, `Created ${nameOf(made.path)}`));
}
keepBar((files) => (files.length ? take(files) : undefined));

function Look(props: { given?: string[] }) {
  const file = signal(props.given?.find(isArchive) ?? "");
  const entries = signal<Packed[] | null>(null);
  const whole = signal({ count: 0, size: 0 });
  const problem = signal("");
  const asking = signal<{ only: string[] } | null>(null);
  const password = signal("");
  const load = async (path: string) => {
    file.set(path);
    entries.set(null);
    whole.set({ count: 0, size: 0 });
    problem.set("");
    try {
      const { entries: found, ...rest } = await archive.list(path);
      if (file() !== path) return;
      whole.set(rest);
      entries.set(found);
    } catch (error) {
      if (file() !== path) return;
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
    problem.set(say("请先在访达中选中压缩包，或按 ⌘O 选择", "Select an archive in Finder first, or press ⌘O to choose one"));
    entries.set([]);
  });
  const go = async (only: string[]) => {
    const made = await extract([file()], password(), only);
    if (made[0]?.failed === LOCKED) {
      if (password()) toast(say("密码不正确", "Incorrect password"), true);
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
        detail={(e) => [e.folder || e.size < 0 ? "" : sizeText(e.size), e.locked ? say("已加密", "Encrypted") : ""].filter(Boolean).join("  ")}
        text={(e) => e.name}
        selectFirst={searchText() !== ""}
        placeholder={say("搜索压缩包中的文件", "Search files in the archive")}
        status={file() ? `${nameOf(file())}  ${entries()?.some((one) => one.size < 0) ? say(`${whole().count} 项`, `${whole().count} item${whole().count === 1 ? "" : "s"}`) : say(`${whole().count} 项，解压后 ${sizeText(whole().size)}`, `${whole().count} item${whole().count === 1 ? "" : "s"}, ${sizeText(whole().size)} when extracted`)}` : ""}
        empty={entries() === null ? "" : problem() || say("未找到文件", "No files found")}
        actions={(e) => [{ title: say("仅解压此项", "Extract only this item"), run: () => go([e.name]) }]}
        always={[
          ...(entries()?.length ? [{ title: say("全部解压", "Extract all"), shortcut: "mod+enter", run: () => go([]) }] : []),
          { title: say("打开其他压缩包…", "Open another archive…"), shortcut: "mod+o", run: pick },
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
      <Text style={{ fontSize: 13, color: colors().text }}>{say("此压缩包需要密码", "This archive needs a password")}</Text>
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
      all={async (files, onStop, onProgress) => {
        const job = archive.pack(files, { kind: kind(), password: kind() === "zip" ? password() : "", onProgress });
        onStop(job.stop);
        const made = await job;
        return files.map((_, n) => (n ? {} : { out: made.path, note: `${nameOf(made.path)}  ${sizeText(made.size)}` }));
      }}
      given={props.given}
      title={say("打包", "Create an archive")}
      folders
      hint={say("将文件和文件夹拖到这里，或先在访达中选中再打开", "Drop files and folders here, or select them in Finder first")}
      go={(n) => say(`打包 ${n} 项`, `Archive ${n} ${n === 1 ? "item" : "items"}`)}
    >
      <Field label={say("格式", "Format")}>
        <Choices label={say("格式", "Format")} value={kind()} options={[{ value: "zip", title: say("zip，通用", "zip, opens anywhere") }, { value: "7z", title: say("7z，更小", "7z, smaller") }, { value: "tar.gz", title: "tar.gz" }]} onChange={(v) => void kind.set(v)} />
      </Field>
      <If when={kind() === "zip"}>
        <TextField label={say("密码（可选）", "Password (optional)")} value={password()} onChange={(v) => password.set(v)} note={say("Windows 自带的解压功能无法打开加密的 zip，对方需要使用 7-Zip 等软件", "Windows’ built-in extractor can’t open encrypted zips. The recipient needs an app like 7-Zip.")} />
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
      if (!archives.length) return toast(say("请先在访达中选中压缩包", "Select an archive in Finder first"), true);
      closePanel();
      await finish(await extract(archives));
    },
  },
  pack: { view: ({ files }) => <Pack given={files} /> },
});
