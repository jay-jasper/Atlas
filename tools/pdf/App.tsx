import { AtlasError, Choices, Field, type Job, pdf, say, TextField, tool } from "atlas-sdk";
import { signal } from "nsh";
import { Files, type Made, savedText } from "../shared/files";
import { saved } from "../shared/saved";

const job = saved("job", "merge");
const JOBS = (): { value: string; title: string; go: string }[] => [
  { value: "merge", title: say("合并成一个", "Merge into one"), go: say("合并", "Merge") },
  { value: "split", title: say("拆成一页一个", "Split into single pages"), go: say("拆开", "Split") },
  { value: "pick", title: say("只要其中几页", "Keep some pages"), go: say("取出来", "Extract pages") },
  { value: "shrink", title: say("变小", "Compress"), go: say("压缩", "Compress") },
  { value: "rotate", title: say("转方向", "Rotate"), go: say("转", "Rotate") },
  { value: "images", title: say("每页变成图片", "Turn pages into images"), go: say("变成图片", "Make images") },
  { value: "lock", title: say("加密码", "Add a password"), go: say("加密码", "Add password") },
  { value: "unlock", title: say("去掉密码", "Remove the password"), go: say("去掉密码", "Remove password") },
];

type OnStop = (stop: () => void) => void;
/** 等一件做完，交出怎么停下。 */
function wait<T>(job: Job<T>, onStop: OnStop): Promise<T> {
  onStop(job.stop);
  return job.catch((error: unknown) => {
    if (error instanceof AtlasError && error.detail === "locked") throw new Error(say("这个 PDF 有密码，填在下面的“密码”里", "This PDF has a password. Enter it below"));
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
        return { out: made.path, note: say(`${made.pages} 个文件`, `${made.pages} files`) };
      }
      case "pick": {
        const made = await wait(pdf.pick(file, pages(), { ...options, add: say(" 选页", " pages") }), onStop);
        return { out: made.path, note: say(`${made.pages} 页`, `${made.pages} pages`) };
      }
      case "rotate": {
        const made = await wait(pdf.rotate(file, Number(turn()) as 90 | 180 | 270, { ...options, only: pages(), add: say(" 转向", " rotated") }), onStop);
        return { out: made.path, note: say(`转了 ${made.pages} 页`, `Rotated ${made.pages} pages`) };
      }
      case "shrink": {
        const made = await wait(pdf.shrink(file, { ...options, add: say(" 小", " small") }), onStop);
        return made ? { out: made.path, note: savedText(made.old, made.size) } : { note: say("已经够小，没有动", "Already small, left as it was") };
      }
      case "images": {
        const made = await wait(pdf.toImages(file, options), onStop);
        return { out: made.path, note: say(`${made.pages} 张图`, `${made.pages} images`) };
      }
      case "lock": {
        const made = await wait(pdf.lock(file, next(), { ...options, add: say(" 加密", " locked") }), onStop);
        return { out: made.path, note: say("打开要密码", "Needs a password to open") };
      }
      default: {
        const made = await wait(pdf.unlock(file, { ...options, add: say(" 没有密码", " unlocked") }), onStop);
        return { out: made.path, note: say("打开不用密码了", "Opens without a password") };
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
      hint={say("把 PDF 拖进来，或者先在访达里选好再打开", "Drop PDFs here, or select them in Finder first")}
      go={() => JOBS().find((j) => j.value === job())!.go}
      problem={(files) =>
        job() === "merge" && files.length < 2 ? say("合并至少要两个 PDF", "Merging takes at least two PDFs")
        : job() === "pick" && !pages().trim() ? say("先写要哪几页", "Enter the pages to keep first")
        : job() === "lock" && !next() ? say("先写新密码", "Enter a new password first") : ""}
    >
      <Field label={say("做什么", "What to do")}>
        <Choices label={say("做什么", "What to do")} value={job()} options={JOBS()} onChange={(v) => void job.set(v)} />
      </Field>
      <If when={job() === "pick" || job() === "rotate"}>
        <TextField testID="pages" label={job() === "pick" ? say("哪几页", "Which pages") : say("哪几页，空着就是全部", "Which pages. Leave empty for all")} value={pages()} onChange={(v) => pages.set(v)} placeholder="1-3, 5, 8-" />
      </If>
      <If when={job() === "rotate"}>
        <Field label={say("转多少", "Turn")}>
          <Choices label={say("转多少", "Turn")} value={turn()} options={[{ value: "90", title: say("向右 90°", "90° right") }, { value: "270", title: say("向左 90°", "90° left") }, { value: "180", title: "180°" }]} onChange={(v) => turn.set(v)} />
        </Field>
      </If>
      <If when={job() === "lock"}><TextField testID="new" label={say("新密码", "New password")} value={next()} onChange={(v) => next.set(v)} note={say("只能用英文字母、数字和符号。忘了就打不开了，Atlas 不会留底", "Use only English letters, digits and symbols. If you forget it, the file can’t be opened. Atlas doesn’t keep a copy")} /></If>
      <TextField testID="password" label={job() === "unlock" ? say("现在的密码", "Current password") : say("密码，PDF 加过密才要填", "Password, only for locked PDFs")} value={password()} onChange={(v) => password.set(v)} />
    </Files>
  );
}
tool({ edit: { view: ({ files }) => <Pdf given={files} /> } });
