// 贴进来的是 curl：拆开看，或者换成代码。看到的就是复制走的，密钥遮着时复制的也遮着。
import { accent, Act, copyText, page, perform, type Result, say, Segments, Sheet, Symbol } from "atlas-sdk";
import { computed, Scroll, signal, Text, View } from "nsh";
import { bodyText, hasSecret, hide, readCurl, type Request } from "./curl";
import { Group, MONO, Title } from "./parts";
import { caveats, fullUrl, type Language, LANGUAGES, write } from "./request";

const way = signal<"parts" | Language>("parts");
function read(text: string): { request: Request | null; wrong: string } {
  try {
    const request = readCurl(text);
    return { request, wrong: request ? "" : say("此 curl 命令中没有网址", "There’s no URL in this curl command") };
  } catch {
    return { request: null, wrong: say("引号未成对，命令可能没有复制完整", "A quote isn’t closed. It may not have been copied in full") };
  }
}
export function Unpack(props: { text: string }) {
  const got = computed(() => read(props.text));
  return (
    <Each of={[got()]}>
      {(now) => <If when={now().request} else={<View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10 }}><Symbol name="exclamationmark.triangle" size={24} color={accent()} /><Text accessibilityLiveRegion="polite" style={{ fontSize: 14, color: page().text }}>{now().wrong}</Text></View>}>{(request) => <Shown request={request()} />}</If>}
    </Each>
  );
}

function Shown(props: { request: Request }) {
  /** 换了一条就重新遮上。 */
  const open = signal(false);
  const secret = hasSecret(props.request);
  /** 窗口窄时“复制”只留图标，不掉到第二行。 */
  const tight = signal(false);
  const now = () => (open() ? props.request : hide(props.request));
  const code = () => (way() === "parts" ? "" : write(now(), way() as Language));
  const row = (note: string, title: string): Result => ({ note, title: title || say("（空的）", "(empty)"), copy: title });
  const files = () => now().body.flatMap((part) => ("file" in part ? [row(say("从文件读取", "Read from file"), part.file)] : []));
  const more = (): Result[] => [
    ...(now().follow ? [row("-L", say("跟随重定向", "Follow redirects"))] : []), ...(now().insecure ? [row("-k", say("跳过证书检查", "Skip certificate checks"))] : []),
    ...(now().proxy ? [row(say("代理", "Proxy"), now().proxy!)] : []), ...(now().seconds ? [row(say("超时", "Timeout"), say(`${now().seconds} 秒`, `${now().seconds} s`))] : []),
    ...now().left.map((one) => row(say("其他选项", "Other option"), one)),
  ];
  const groups = () => [
    { title: say("请求", "Request"), symbol: "paperplane", rows: [row(say("方法", "Method"), now().method), row(say("网址", "URL"), fullUrl(now())), ...(now().user ? [row(say("用户名", "User name"), now().user![0]), row(say("密码", "Password"), now().user![1])] : [])] },
    { title: say("参数", "Parameters"), symbol: "questionmark.circle", rows: now().params.map(([name, value]) => row(name, value)) },
    { title: say("请求头", "Headers"), symbol: "list.bullet", rows: now().headers.map(([name, value]) => row(name, value)) },
    { title: say("表单", "Form"), symbol: "square.and.pencil", rows: now().form.map((field) => row(field.name, field.file ? say(`文件 ${field.value}`, `File ${field.value}`) : field.value)) },
    { title: say("正文", "Body"), symbol: "doc.text", rows: files() },
  ].filter((group) => group.rows.length);
  return (
    <View style={{ flex: 1, gap: 12 }}>
      <View onLayout={({ bounds }) => tight.set(bounds.size.width < 500)} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Segments label={say("显示方式", "View as")} value={way()} options={[{ value: "parts", title: say("分项", "Parts") }, ...LANGUAGES]} onChange={(next) => way.set(next)} />
        <View style={{ flexDirection: "row", gap: tight() ? 5 : 8 }}>
          <If when={secret}><Act symbol={open() ? "eye" : "eye.slash"} title={open() ? say("包含密钥", "Keys included") : say("密钥已隐藏", "Keys hidden")} on={open()} onPress={() => open.set(!open())} /></If>
          <If when={code()}><Act strong bare={tight()} symbol="doc.on.doc" title={say("复制", "Copy")} onPress={() => perform(() => copyText(code()))} /></If>
        </View>
      </View>
      <Scroll style={{ flex: 1 }}>
        <If when={code()} else={
          <View style={{ paddingBottom: 8, gap: 16 }}>
            <Each of={groups()} key={(group) => group.title}>{(group) => <Group title={group().title} symbol={group().symbol} rows={group().rows} />}</Each>
            <If when={bodyText(now())}>
              {(text) => (
                <View style={{ gap: 8 }}>
                  <Title symbol="doc.text" title={say("正文", "Body")}><Act symbol="doc.on.doc" title={say("复制正文", "Copy body")} onPress={() => perform(() => copyText(text()))} /></Title>
                  <Code text={text()} />
                </View>
              )}
            </If>
            <If when={more().length}><Group title={say("其他", "Also")} symbol="ellipsis.circle" rows={more()} /></If>
          </View>
        }>
          <View style={{ paddingBottom: 8, gap: 10 }}>
            <Code text={code()} />
            <Each of={caveats(now(), way() as Language)}>{(one) => <Text style={{ paddingHorizontal: 4, fontSize: 12, lineHeight: 18, color: page().sub }}>{one()}</Text>}</Each>
          </View>
        </If>
      </Scroll>
    </View>
  );
}
const Code = (props: { text: string }) => <Sheet><Text testID="code" style={{ paddingHorizontal: 18, paddingVertical: 14, userSelect: "text", fontSize: 12, lineHeight: 20, fontFamily: MONO, color: page().text }}>{props.text.slice(0, 20_000)}</Text></Sheet>;
