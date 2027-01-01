// 扫码快传：窗口开着就有一个临时网页，手机扫码能拿电脑给的、也能传回来。窗口一关，网页就没了。
import { accent, Act, copyText, Desk, DeskBar, fade, files as dialogs, inkOn, menuBar, Nothing, openCommand, openWindow, type Offered, page, perform, say, selection, share, type Share as Sharing, type Shared, Sheet, Symbol, toast, tool, vision, why } from "atlas-sdk";
import { cleanup, effect, Image, type JSX, keymap, Scroll, signal, Text, View } from "nsh";
import { Input, TitleBar } from "nsh/base";
import { Menu } from "nsh/desktop";
import { nameOf, pathOf } from "../shared/files";
import { sizeText } from "../shared/units";
import { paint } from "./bar";

interface Page extends Shared { picture: string }
interface Got { id: number; from: string; file?: string; size?: number; words?: string }
const QR = 208;
const percent = (at: number) => `${Math.round(at * 100)}%`;

/** 窗口开着时，再给它几个文件：网页不换，手机不用重新扫。 */
let more: ((paths: string[]) => unknown) | undefined;

function Share(props: { files?: string[]; text?: string }) {
  const web = signal<Page | null>(null);
  const failed = signal("");
  const offered = signal<Offered[]>([]);
  const got = signal<Got[]>([]);
  const visitor = signal("");
  const moving = signal<Record<number, { name: string; at: number; sending: boolean }>>({});
  const text = signal(props.text ?? "");
  const over = signal(false);
  let sharing: Sharing | undefined;
  /** 每开一次加一；旧的说的话不听。 */
  let round = 0;
  let count = 0;
  let given = props.files ?? [];
  const keep = (one: Omit<Got, "id">) => got.set([{ id: ++count, ...one }, ...got()]);
  const open = async (address = "") => {
    const mine = ++round;
    const now = <A extends unknown[]>(run: (...all: A) => void) => (...all: A) => { if (mine === round) run(...all); };
    sharing?.close();
    sharing = undefined;
    web.set(null);
    failed.set("");
    visitor.set("");
    moving.set({});
    paint();
    try {
      const next = await share.open({
        onOpen: now((page) => void perform(async () => {
          const picture = await vision.showCode(page.link, QR * 2);
          if (mine === round) web.set({ ...page, picture });
        })),
        onOffered: now((all) => offered.set(all)),
        onVisit: now((device) => visitor.set(device || say("一台设备", "A device"))),
        onFile: now(({ path, size, from }) => keep({ file: path, size, from })),
        onText: now((words, from) => keep({ words, from })),
        onMoving: now((id, one) => {
          const { [id]: old, ...rest } = moving();
          moving.set(one ? { ...rest, [id]: one } : rest);
          paint(Object.values(moving()).map(({ at }) => at), !one && old !== undefined && old.at >= 1);
        }),
        onTrouble: now((name, code) => toast(`${name}  ${why(code)}`, true)),
        onEnd: now((code) => {
          sharing = undefined;
          web.set(null);
          moving.set({});
          paint();
          failed.set(why(code) || say("网页意外关闭", "The page closed unexpectedly"));
        }),
      }, { address });
      if (mine !== round) return next.close();
      sharing = next;
      // 换了地址，挑好的还在
      if (given.length) await next.add(given);
      if (text().trim()) await next.text(text());
    } catch (error) {
      if (mine === round) failed.set((error as Error).message);
    }
  };
  const add = (paths: string[]) => perform(async () => {
    if (!paths.length) return;
    given = [...new Set([...given, ...paths])];
    await sharing?.add(paths);
  });
  const coming = () => Object.entries(moving()).filter(([, one]) => !one.sending);
  const drop = (offer: Offered) => {
    given = given.filter((path) => nameOf(path) !== offer.name);
    void perform(() => sharing?.remove(offer));
  };
  const pick = async () => void add(await dialogs.pick({ many: true, files: true, folders: true }));
  void open();
  more = add;
  cleanup(() => {
    round++;
    sharing?.close();
    if (more === add) more = undefined;
    paint();
  });
  let typing: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    const now = text();
    clearTimeout(typing);
    typing = setTimeout(() => void perform(() => sharing?.text(now)), 300);
  });
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+o", () => void perform(pick), here);
  const another = () =>
    void Menu.popup([
      ...(web()?.others ?? []).map((one) => ({ label: `${one.address}  ${one.name}`, checked: one.address === web()?.address, onSelect: () => void open(one.address) })),
      { type: "separator" as const },
      { label: say("生成新网址", "Create a new address"), onSelect: () => void open(web()?.address) },
    ]);

  return (
    <Desk>
      <View
        onFileDragEnter={() => over.set(true)}
        onFileDragLeave={() => over.set(false)}
        onFileDrop={({ uris }) => {
          over.set(false);
          void add(uris.map(pathOf));
        }}
        style={{ flex: 1, flexDirection: "row" }}
      >
        <View style={{ width: 316, backgroundColor: accent() }}>
          <TitleBar style={{ height: 52 }} />
          <View style={{ flex: 1, paddingHorizontal: 34, paddingBottom: 26 }}>
            <Text role="header" style={{ fontSize: 26, lineHeight: 32, fontWeight: 700, color: inkOn(accent()) }}>{say("用手机相机扫描", "Scan with your phone’s camera")}</Text>
            <View style={{ marginTop: 22, width: 248, height: 248, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF" }}>
              <If when={web()} else={<Text style={{ paddingHorizontal: 22, fontSize: 13, lineHeight: 19, textAlign: "center", color: "#1D1D1F" }}>{failed() || say("正在打开…", "Opening…")}</Text>}>
                {(now) => <Image src={now().picture} accessibilityLabel={say("网页的二维码", "QR code for the page")} style={{ width: QR, height: QR }} />}
              </If>
            </View>
            <Text style={{ marginTop: 18, fontSize: 13, lineHeight: 19, color: inkOn(accent()) }}>
              {visitor() ? say(`${visitor()} 已打开网页`, `${visitor()} opened the page`) : say("手机和电脑需要连接同一个 Wi-Fi。关闭此窗口后，网页随即失效。", "Your phone must be on the same Wi-Fi. The page stops working when you close this window.")}
            </Text>
            <View style={{ flex: 1 }} />
            <View style={{ flexDirection: "row", gap: 8 }}>
              <If when={web()} else={<If when={failed()}><Pale title={say("重试", "Try again")} onPress={() => void open()} /></If>}>
                <Pale title={say("复制网址", "Copy address")} onPress={() => void perform(() => copyText(web()!.link))} />
                <Pale title={say("更换地址…", "Change…")} onPress={another} />
              </If>
            </View>
          </View>
        </View>
        <View style={{ flex: 1, backgroundColor: over() ? fade(accent(), 0.12) : "transparent" }}>
          <DeskBar title={say("发送到手机", "Send to your phone")} note={say("也可以将文件拖到这里", "You can also drop files here")}>
            <Act title={say("选择文件…", "Choose files…")} symbol="plus" onPress={() => perform(pick)} />
          </DeskBar>
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: 22, paddingBottom: 24, gap: 8 }}>
              <Input
                multiline
                autoCorrect={false}
                accessibilityLabel={say("发送到手机的文字", "Text for your phone")}
                placeholder={say("也可以输入文字或粘贴网址，手机上会立即显示", "Or enter some text or paste a link to show it on the phone right away")}
                value={text()}
                onChange={({ value }) => text.set(value)}
                style={{ height: 76, paddingHorizontal: 14, paddingVertical: 11, borderRadius: 14, fontSize: 14, lineHeight: 20, backgroundColor: page().water, color: page().text, placeholderColor: page().sub }}
              />
              <Each of={offered()} key={(one) => one.id}>
                {(one) => (
                  <Row symbol="doc" title={one().name} note={moving()[one().id]?.sending ? say(`正在发送 ${percent(moving()[one().id]!.at)}`, `Sending ${percent(moving()[one().id]!.at)}`) : sizeText(one().size)}>
                    <Act bare symbol="xmark" title={say(`移除 ${one().name}`, `Remove ${one().name}`)} onPress={() => drop(one())} />
                  </Row>
                )}
              </Each>
              <Text role="header" style={{ marginTop: 20, marginBottom: 4, fontSize: 17, fontWeight: 700, color: page().text }}>{say("来自手机", "From your phone")}</Text>
              <Each of={coming()} key={([id]) => id}>
                {(one) => <Row symbol="arrow.down" title={one()[1].name} note={percent(one()[1].at)} />}
              </Each>
              <Each of={got()} key={(one) => one.id}>
                {(one) => (
                  <Row symbol={one().file ? "photo.on.rectangle" : "text.alignleft"} title={one().file ? nameOf(one().file!) : one().words!} note={one().file ? sizeText(one().size ?? 0) : ""} lines={one().file ? 1 : 4}>
                    {one().file
                      ? <Act title={say("在访达中显示", "Show in Finder")} onPress={() => perform(() => dialogs.reveal(one().file!))} />
                      : <Act title={say("复制", "Copy")} onPress={() => perform(() => copyText(one().words!))} />}
                  </Row>
                )}
              </Each>
              <If when={!got().length && !coming().length}>
                <Nothing symbol="iphone" title={say("还没有收到内容", "Nothing received yet")} note={say("在手机网页上选择照片或文件，或者发送一段文字。文件保存到“下载”。同一网络中的其他人可能看到传输的内容，请勿用来发送密码。", "Choose photos or files on the phone’s page, or send some text. Files are saved to Downloads. Others on the same network might see what’s sent, so don’t send passwords this way.")} />
              </If>
            </View>
          </Scroll>
        </View>
      </View>
    </Desk>
  );
}

/** 强调色底上的按钮。 */
const Pale = (props: { title: string; onPress: () => void }) => (
  <View role="button" accessibilityLabel={props.title} onPress={props.onPress} activeStyle={{ opacity: 0.7 }} hoverStyle={{ backgroundColor: fade(inkOn(accent()), 0.28) }} style={{ height: 32, paddingHorizontal: 14, borderRadius: 16, justifyContent: "center", backgroundColor: fade(inkOn(accent()), 0.16) }}>
    <Text style={{ fontSize: 13, fontWeight: 600, color: inkOn(accent()) }}>{props.title}</Text>
  </View>
);
const Row = (props: { symbol: string; title: string; note: string; lines?: number; children?: JSX.Element }) => (
  <Sheet style={{ minHeight: 48, paddingLeft: 14, paddingRight: 10, paddingVertical: 8, gap: 11, flexDirection: "row", alignItems: "center" }}>
    <Symbol name={props.symbol} size={15} color={accent()} />
    <Text style={{ flex: 1, numberOfLines: props.lines ?? 1, fontSize: 13, lineHeight: 19, color: page().text }}>{props.title}</Text>
    <Text style={{ fontSize: 12, color: page().sub }}>{props.note}</Text>
    {props.children}
  </Sheet>
);

menuBar.onDrop((files) => {
  if (!more) return openWindow("share", { files });
  void more(files);
  return openWindow("share");
});
tool({
  share: { window: { title: () => say("扫码快传", "Scan to share"), width: 860, height: 600, minWidth: 720, minHeight: 540, view: (input) => <Share files={input.files} text={input.text} /> } },
  send: {
    async run() {
      const found = await selection.read();
      if (!found.files?.length && !found.text?.trim()) return toast(say("请先选中文件或文字", "Select some files or text first"), true);
      await openCommand("share", { files: found.files, text: found.files?.length ? undefined : found.text });
    },
  },
});
