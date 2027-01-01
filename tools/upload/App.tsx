import { activity, allowAddress, Button, Choices, clipboard, closePanel, colors, copyText, db, Field, files as dialogs, Form, List, menuBar, openCommand, openLink, say, searchText, secrets, selection, setChrome, TextField, toast, Toggle, tool, working } from "atlas-sdk";
import { resource, signal, Text, View } from "nsh";
import { AUTHS, EMPTY, filled, homeOf, HOSTS, type Host, keyOf, mine, ready as canSend, type Web } from "./hosts";
import { bucket, placeOf, sendAll, tryOut, web } from "./send";
import { KeyField, keepKeys } from "../shared/keyField";
import { nameOf } from "../shared/files";
import { saved } from "../shared/saved";

/** 除了密钥的设置。密钥另外交给 Atlas 存，这里读不到。 */
const store = saved("store", EMPTY);
const now = () => ({ ...EMPTY, ...store() });
const ready = db.run([{ sql: "CREATE TABLE IF NOT EXISTS sent (link TEXT PRIMARY KEY, name TEXT, at INTEGER)" }]);
const picture = (link: string) => /\.(png|jpe?g|gif|webp|avif|heic)$/i.test(link);
const written = (link: string, name: string) => (now().copy === "markdown" ? `${picture(link) ? "!" : ""}[${name}](${link})` : link);

/** 换过地址就不算有，要重新填。 */
const hasKey = () => secrets.has(keyOf(now()), { for: homeOf(now()) }).catch(() => false);
async function send(paths: string[]): Promise<void> {
  await store.ready;
  await keepKeys();
  const has = await hasKey();
  if (!canSend(now(), has)) return openCommand("setup");
  const target = now().kind === "s3" ? bucket(now()) : web(now(), has);
  if (target.home && !(await allowAddress(target.home))) return toast(say("未允许连接此地址", "Connecting to this address wasn’t allowed"), true);
  closePanel();
  const title = paths.length > 1 ? say(`上传 ${paths.length} 个文件`, `Uploading ${paths.length} ${paths.length === 1 ? "file" : "files"}`) : say(`上传 ${nameOf(paths[0]!)}`, `Uploading ${nameOf(paths[0]!)}`);
  const job = sendAll(target, paths, now().kind === "s3" ? (path) => placeOf(now().path, path) : nameOf, (progress) => { activity.set({ id: "send", title, progress }); paint(title, progress); });
  activity.set({ id: "send", title, progress: 0 });
  try {
    const done = await working(title, job.done, job.stop);
    const good = done.filter((d) => !d.failed);
    await ready;
    if (good.length) {
      await db.run(good.map((d) => ({ sql: "INSERT OR REPLACE INTO sent (link, name, at) VALUES (?, ?, ?)", params: [d.link!, nameOf(d.file), Date.now()] })));
      await clipboard.write({ text: good.map((d) => written(d.link!, nameOf(d.file))).join("\n") });
    }
    const bad = done.find((d) => d.failed);
    if (bad) toast(`${good.length ? say(`已上传 ${good.length} 个。`, `${good.length} uploaded. `) : ""}${nameOf(bad.file)}${say("：", ": ")}${bad.failed}`, true);
    else toast(say("已上传，链接已复制", "Uploaded. Link copied."));
  } catch (error) {
    toast((error as Error).message, true);
  } finally {
    activity.end("send");
    paint();
  }
}
/** 菜单栏图标：传的时候旁边转一圈，传完回到只有图标。 */
function paint(tip = "", progress?: number): void {
  if (!menuBar.on()) return;
  const ring = progress === undefined ? undefined : { ring: progress };
  void menuBar.set(ring ? { parts: [{ icon: "assets/bar.svg" }, ring], small: ring, tip } : {});
}
menuBar.onDrop((files) => (files.length ? send(files) : undefined));

function Setup() {
  setChrome({ search: false, title: say("上传设置", "Upload settings") });
  const said = signal("");
  const change = (next: Partial<typeof EMPTY>) => void store.set({ ...now(), ...next });
  const field = (key: "end" | "region" | "bucket" | "key" | "base" | "path", label: string, hint = "") => <TextField testID={key} label={label} value={now()[key]} onChange={(v) => change({ [key]: v })} placeholder={hint} />;
  const test = async () => {
    said.set(say("正在测试", "Testing"));
    try {
      await keepKeys();
      const has = await hasKey();
      const { home } = now().kind === "s3" ? bucket(now()) : web(now(), has);
      if (home && !(await allowAddress(home))) throw new Error(say("未允许连接此地址", "Connecting to this address wasn’t allowed"));
      said.set(await tryOut(now(), has));
    } catch (error) {
      said.set((error as Error).message);
    }
  };
  return (
    <Form>
      <Field label={say("上传到", "Upload to")}>
        <Choices label={say("上传到", "Upload to")} value={now().kind} options={[{ value: "s3", title: say("云存储（R2、OSS、COS、S3）", "Cloud storage (R2, S3, B2)") }, { value: "web", title: say("图床", "Image host") }]} onChange={(kind) => { said.set(""); change({ kind }); }} />
      </Field>
      <If when={now().kind === "s3"} else={<WebFields change={change} />}>
      {field("end", say("服务地址", "Endpoint"), "https://….r2.cloudflarestorage.com")}
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={{ flex: 1 }}>{field("bucket", say("存储桶", "Bucket"))}</View>
        <View style={{ flex: 1 }}>{field("region", say("区域", "Region"), "auto")}</View>
      </View>
      {field("key", say("访问编号", "Access key ID"))}
      <KeyField testID="secret" label={say("密钥", "Secret access key")} name={keyOf(now())} home={homeOf(now())} />
      {field("base", say("公开访问网址", "Public address"), "https://img.example.com")}
      {field("path", say("文件命名", "File name"), EMPTY.path)}
      <Toggle label={say("存储桶名写在域名里", "Bucket in the host name")} note={say("阿里云 OSS、腾讯云 COS 需要打开", "Required by some providers")} value={now().inHost} onChange={(inHost) => change({ inHost })} />
      </If>
      <Field label={say("上传后复制", "Copy after upload")}>
        <Choices label={say("上传后复制", "Copy after upload")} value={now().copy} options={[{ value: "link", title: say("链接", "Link") }, { value: "markdown", title: "Markdown" }]} onChange={(copy) => change({ copy })} />
      </Field>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Button title={say("测试", "Test")} onPress={() => void test()} />
        <Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{said()}</Text>
      </View>
    </Form>
  );
}
/** 图床的几格。认识的图床只要网址和密钥，别的收在“自己填”里。 */
function WebFields(props: { change: (next: Partial<typeof EMPTY>) => void }) {
  const host = () => HOSTS[now().host];
  const mineNow = () => mine(now());
  const put = (next: Partial<Web>) => props.change({ webs: { ...now().webs, [now().host]: { ...mineNow(), ...next } } });
  const line = (key: "url" | "field" | "name" | "pick", label: string, hint = "", note?: string) => <TextField testID={key} label={label} value={mineNow()[key]} onChange={(v) => put({ [key]: v })} placeholder={hint} note={note} />;
  const plain = () => /^http:/i.test(filled(now()).url) ? say("http 未加密，同一网络中的其他人可能看到密钥", "http isn’t encrypted, so others on the network may see the key") : undefined;
  const auth = () => AUTHS.find((one) => one.id === mineNow().auth)!;
  return (
    <>
      <Field label={say("图床服务", "Image host")}>
        <Choices label={say("图床服务", "Image host")} value={now().host} options={(Object.keys(HOSTS) as Host[]).map((id) => ({ value: id, title: HOSTS[id].title() }))} onChange={(host) => props.change({ host })} />
      </Field>
      <If when={!host().url}>{line("url", say("图床网址", "Address"), now().host === "own" ? "https://img.example.com/upload" : "https://img.example.com", plain())}</If>
      <If when={now().host === "own"}>
        <View style={{ gap: 16 }}>
          <View style={{ flexDirection: "row", gap: 12 }}>
            <View style={{ flex: 1 }}>{line("field", say("文件字段名", "File field name"), "file")}</View>
            <View style={{ flex: 1 }}>{line("pick", say("链接在响应中的位置", "Link path in the response"), "data.url", say("留空则自动查找", "Leave empty to find it automatically"))}</View>
          </View>
          <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
            <Field label={say("密钥发送位置", "Send the key in")}>
              <Choices label={say("密钥发送位置", "Send the key in")} value={mineNow().auth} options={AUTHS.map((one) => ({ value: one.id, title: one.title() }))} onChange={(auth) => put({ auth })} />
            </Field>
            <If when={auth().usual}><View style={{ flex: 1 }}>{line("name", say("字段名", "Field name"), auth().usual)}</View></If>
          </View>
        </View>
      </If>
      <If when={now().host !== "own" || mineNow().auth !== "none"}><KeyField testID="token" label={say("密钥", "Key")} name={keyOf(now())} home={homeOf(now())} tidy={(key) => (filled(now()).auth === "bearer" ? key.replace(/^Bearer\s+/i, "") : key)} note={host().where()} /></If>
      <If when={now().host === "own"}>
        <TextField testID="more" lines={3} label={say("附加内容", "Extra fields")} value={mineNow().more} onChange={(more) => put({ more })} placeholder={"Accept: application/json\nalbum_id=3"} note={say("每行一项。“名称: 值”表示请求头，“名称=值”表示表单字段。", "One per line. “Name: value” is a header, “name=value” is a form field.")} />
      </If>
    </>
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
      placeholder={say("查找上传记录", "Find an upload")}
      empty={say("还没有上传记录", "No uploads yet")}
      actions={(r) => [{ title: say("复制链接", "Copy link"), run: () => copyText(written(r.link, r.name)) }, { title: say("打开", "Open"), run: () => openLink(r.link) }]}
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
