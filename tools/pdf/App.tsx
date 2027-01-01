import { AtlasError, Choices, Field, type Job, pdf, say, TextField, tool } from "atlas-sdk";
import { signal } from "nsh";
import { Files, type Made, savedText } from "../shared/files";
import { saved } from "../shared/saved";

const job = saved("job", "merge");
const JOBS = (): { value: string; title: string; go: string }[] => [
  { value: "merge", title: say("合并为一个文件", "Merge into one file"), go: say("合并", "Merge") },
  { value: "split", title: say("拆分为单页", "Split into single pages"), go: say("拆分", "Split") },
  { value: "pick", title: say("提取部分页面", "Extract some pages"), go: say("提取页面", "Extract pages") },
  { value: "shrink", title: say("压缩", "Compress"), go: say("压缩", "Compress") },
  { value: "rotate", title: say("旋转", "Rotate"), go: say("旋转", "Rotate") },
  { value: "images", title: say("每页转为图片", "Turn pages into images"), go: say("转为图片", "Convert to images") },
  { value: "lock", title: say("添加密码", "Add a password"), go: say("添加密码", "Add password") },
  { value: "unlock", title: say("移除密码", "Remove the password"), go: say("移除密码", "Remove password") },
];

type OnStop = (stop: () => void) => void;
/** 等一件做完，交出怎么停下。 */
function wait<T>(job: Job<T>, onStop: OnStop): Promise<T> {
  onStop(job.stop);
  return job.catch((error: unknown) => {
    if (error instanceof AtlasError && error.detail === "locked") throw new Error(say("这个 PDF 有密码，请在下方的“当前密码”中输入", "This PDF has a password. Enter it under Current password below."));
    throw error;
  });
}

function Pdf(props: { given?: string[] }) {
  const pages = signal("");
  const turn = signal("90");
  const password = signal("");
  const next = signal("");
  const make = async (file: string, onStop: OnStop, onProgress: (part: number) => void): Promise<Omit<Made, "file">> => {
    const options = { password: password(), onProgress };
    switch (job()) {
      case "split": {
        const made = await wait(pdf.split(file, options), onStop);
        return { out: made.path, note: say(`${made.pages} 个文件`, `${made.pages} ${made.pages === 1 ? "file" : "files"}`) };
      }
      case "pick": {
        const made = await wait(pdf.pick(file, pages(), { ...options, add: say(" 选页", " pages") }), onStop);
        return { out: made.path, note: say(`${made.pages} 页`, `${made.pages} ${made.pages === 1 ? "page" : "pages"}`) };
      }
      case "rotate": {
        const made = await wait(pdf.rotate(file, Number(turn()) as 90 | 180 | 270, { ...options, only: pages(), add: say(" 旋转", " rotated") }), onStop);
        return { out: made.path, note: say(`已旋转 ${made.pages} 页`, `Rotated ${made.pages} ${made.pages === 1 ? "page" : "pages"}`) };
      }
      case "shrink": {
        const made = await wait(pdf.shrink(file, { ...options, add: say(" 压缩", " compressed") }), onStop);
        return made ? { out: made.path, note: savedText(made.old, made.size) } : { note: say("文件已经足够小，未更改", "Already small enough, so it wasn’t changed") };
      }
      case "images": {
        const made = await wait(pdf.toImages(file, options), onStop);
        return { out: made.path, note: say(`${made.pages} 张图片`, `${made.pages} ${made.pages === 1 ? "image" : "images"}`) };
      }
      case "lock": {
        const made = await wait(pdf.lock(file, next(), { ...options, add: say(" 加密", " encrypted") }), onStop);
        return { out: made.path, note: say("打开时需要密码", "Needs a password to open") };
      }
      default: {
        const made = await wait(pdf.unlock(file, { ...options, add: say(" 无密码", " no password") }), onStop);
        return { out: made.path, note: say("打开时不再需要密码", "No longer needs a password to open") };
      }
    }
  };
  const merge = async (files: string[], onStop: OnStop, onProgress: (part: number) => void) => {
    const made = await wait(pdf.merge(files, { password: password(), onProgress, add: say(" 合并", " merged") }), onStop);
    return made.starts.map((page, n) => ({ out: n ? undefined : made.path, note: say(`从第 ${page} 页开始`, `Starts at page ${page}`) }));
  };
  return (
    <Files
      make={job() === "merge" ? undefined : make}
      many={2}
      all={merge}
      given={props.given}
      title={say("PDF 工具", "PDF tools")}
      types={["pdf"]}
      ordered={job() === "merge"}
      hint={say("将 PDF 拖到这里，或先在访达中选中再打开", "Drop PDFs here, or select them in Finder first")}
      go={() => JOBS().find((j) => j.value === job())!.go}
      problem={(files) =>
        job() === "merge" && files.length < 2 ? say("至少需要两个 PDF 才能合并", "You need at least two PDFs to merge")
        : job() === "pick" && !pages().trim() ? say("请先输入要提取的页码", "Enter the pages to extract first")
        : job() === "lock" && !next() ? say("请先输入新密码", "Enter a new password first") : ""}
    >
      <Field label={say("操作", "Action")}>
        <Choices label={say("操作", "Action")} value={job()} options={JOBS()} onChange={(v) => void job.set(v)} />
      </Field>
      <If when={job() === "pick" || job() === "rotate"}>
        <TextField testID="pages" label={job() === "pick" ? say("页码", "Pages") : say("页码，留空表示全部", "Pages. Leave empty for all")} value={pages()} onChange={(v) => pages.set(v)} placeholder="1-3, 5, 8-" />
      </If>
      <If when={job() === "rotate"}>
        <Field label={say("旋转角度", "Rotation")}>
          <Choices label={say("旋转角度", "Rotation")} value={turn()} options={[{ value: "90", title: say("向右 90°", "90° right") }, { value: "270", title: say("向左 90°", "90° left") }, { value: "180", title: "180°" }]} onChange={(v) => turn.set(v)} />
        </Field>
      </If>
      <If when={job() === "lock"}><TextField testID="new" label={say("新密码", "New password")} value={next()} onChange={(v) => next.set(v)} note={say("只能使用英文字母、数字和符号。忘记密码后将无法打开文件，Atlas 不会保存密码。", "Use only English letters, digits and symbols. If you forget it, the file can’t be opened. Atlas doesn’t save the password.")} /></If>
      <TextField testID="password" label={job() === "unlock" ? say("当前密码", "Current password") : say("密码，仅加密的 PDF 需要填写", "Password, only for encrypted PDFs")} value={password()} onChange={(v) => password.set(v)} />
    </Files>
  );
}
tool({ edit: { view: ({ files }) => <Pdf given={files} /> } });
