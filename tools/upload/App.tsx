import { activity, Button, Choices, clipboard, closePanel, colors, copyText, db, Field, files as dialogs, Form, List, openCommand, program, say, searchText, selection, setChrome, TextField, toast, Toggle, tool, working } from "atlas-sdk";
import { resource, signal, Text, View } from "nsh";
import { nameOf, run } from "../shared/files";
import { saved } from "../shared/saved";

const EMPTY = { end: "", region: "", bucket: "", key: "", secret: "", base: "", path: "{year}/{month}/{random}.{ext}", inHost: false, copy: "link" };
/** 密钥跟着设置存在这个工具自己的加密数据库里。 */
const store = saved("store", EMPTY);
const now = () => ({ ...EMPTY, ...store() });
const ready = db.run([{ sql: "CREATE TABLE IF NOT EXISTS sent (link TEXT PRIMARY KEY, name TEXT, at INTEGER)" }]);
const picture = (link: string) => /\.(png|jpe?g|gif|webp|avif|heic)$/i.test(link);
const written = (link: string, name: string) => (now().copy === "markdown" ? `${picture(link) ? "!" : ""}[${name}](${link})` : link);

async function send(paths: string[]): Promise<void> {
  await store.ready;
  if (!now().bucket) return openCommand("setup");
  closePanel();
  const title = paths.length > 1 ? say(`上传 ${paths.length} 个文件`, `Uploading ${paths.length} files`) : say(`上传 ${nameOf(paths[0]!)}`, `Uploading ${nameOf(paths[0]!)}`);
  const job = run("upload", { ...now(), files: paths }, { step: (progress) => activity.set({ id: "send", title, progress }) });
  try {
    const done = await working(title, job.done, job.stop);
    const good = done.filter((d) => !d.failed);
    await ready;
    if (good.length) {
      await db.run(good.map((d) => ({ sql: "INSERT OR REPLACE INTO sent (link, name, at) VALUES (?, ?, ?)", params: [d.note!, nameOf(d.file), Date.now()] })));
      await clipboard.write({ text: good.map((d) => written(d.note!, nameOf(d.file))).join("\n") });
    }
    const bad = done.find((d) => d.failed);
    if (bad) toast(`${good.length ? say(`${good.length} 个传好了。`, `${good.length} uploaded. `) : ""}${nameOf(bad.file)}：${bad.failed}`, true);
    else toast(say("传好了，链接已复制", "Uploaded. Link copied"));
  } catch (error) {
    toast((error as Error).message, true);
  } finally {
    activity.end("send");
  }
}
function Setup() {
  setChrome({ search: false, title: say("上传到哪", "Where to upload") });
  const said = signal("");
  const change = (next: Partial<typeof EMPTY>) => void store.set({ ...now(), ...next });
  const field = (key: "end" | "region" | "bucket" | "key" | "secret" | "base" | "path", label: string, hint = "") => <TextField testID={key} label={label} value={now()[key]} onChange={(v) => change({ [key]: v })} placeholder={hint} />;
  const test = async () => {
    said.set(say("正在试", "Testing"));
    try {
      said.set((await program.json<string>("upload", ["test"], { input: JSON.stringify(now()), seconds: 60 })) || say("通了，能上传", "It works"));
    } catch (error) {
      said.set((error as Error).message);
    }
  };
  return (
    <Form>
      {field("end", say("服务地址", "Endpoint"), "https://….r2.cloudflarestorage.com")}
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={{ flex: 1 }}>{field("bucket", say("存储桶", "Bucket"))}</View>
        <View style={{ flex: 1 }}>{field("region", say("区域", "Region"), "auto")}</View>
      </View>
      {field("key", say("访问编号", "Access key ID"))}
      <TextField testID="secret" label={say("密钥", "Secret access key")} value={now().secret} secret onChange={(secret) => change({ secret })} />
      {field("base", say("别人用什么网址看", "Public address"), "https://img.example.com")}
      {field("path", say("存成什么名字", "File name"), EMPTY.path)}
      <Toggle label={say("桶名写在域名里", "Bucket in the host name")} note={say("阿里云 OSS、腾讯云 COS 要打开", "Needed for some providers")} value={now().inHost} onChange={(inHost) => change({ inHost })} />
      <Field label={say("传完复制", "Copy after upload")}>
        <Choices label={say("传完复制", "Copy after upload")} value={now().copy} options={[{ value: "link", title: say("链接", "Link") }, { value: "markdown", title: "Markdown" }]} onChange={(copy) => change({ copy })} />
      </Field>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Button title={say("试一试", "Test")} onPress={() => void test()} />
        <Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{said()}</Text>
      </View>
    </Form>
  );
}
function Sent() {
  const rows = resource(async () => (await ready, db.query<{ link: string; name: string; at: number }>("SELECT link, name, at FROM sent ORDER BY at DESC LIMIT 500")));
  return (
    <List
      items={(rows() ?? []).filter((r) => `${r.name} ${r.link}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={rows.loading()}
      id={(r) => r.link}
      title={(r) => r.name}
      detail={(r) => new Date(r.at).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
      text={(r) => r.link}
      selectFirst={searchText() !== ""}
      placeholder={say("找传过的", "Find an upload")}
      empty={say("还没有传过", "Nothing uploaded yet")}
      actions={(r) => [{ title: say("复制链接", "Copy link"), run: () => copyText(written(r.link, r.name)) }, { title: say("打开", "Open"), run: () => program.run("open-link", [r.link]) }]}
    />
  );
}
tool({
  send: {
    async run(input) {
      const paths = input.files ?? (await selection.read().catch(() => null))?.files ?? (await dialogs.pick({ many: true }));
      if (paths.length) await send(paths);
    },
  },
  setup: { view: () => <Setup /> },
  sent: { view: () => <Sent /> },
});
