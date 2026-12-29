// 扫码快传：窗口开着就有一个临时网页，手机扫码能拿电脑给的、也能传回来。窗口一关，网页就没了。
import { accent, Act, copyText, Desk, DeskBar, fade, files as dialogs, inkOn, Nothing, openCommand, page, perform, program, type Running, say, selection, Sheet, Symbol, toast, tool } from "atlas-sdk";
import { cleanup, effect, Image, type JSX, keymap, Scroll, signal, Text, View } from "nsh";
import { Input, TitleBar } from "nsh/base";
import { Menu } from "nsh/desktop";
import { nameOf, pathOf } from "../shared/files";
import { sizeText } from "../shared/units";

interface Offer { id: number; name: string; size: number }
interface Page { link: string; picture: string; address: string; others: { name: string; address: string }[] }
interface Got { id: number; from: string; file?: string; size?: number; words?: string }
type Message = Partial<Page> & { offered?: Offer[]; visit?: string; file?: string; size?: number; words?: string; from?: string; problem?: string; moving?: number; moved?: number; name?: string; at?: number; sending?: boolean; whole?: boolean };
const QR = 208;
const percent = (at: number) => `${Math.round(at * 100)}%`;

function Share(props: { files?: string[]; text?: string }) {
  const web = signal<Page | null>(null);
  const failed = signal("");
  const offered = signal<Offer[]>([]);
  const got = signal<Got[]>([]);
  const visitor = signal("");
  const moving = signal<Record<number, { name: string; at: number; sending: boolean }>>({});
  const text = signal(props.text ?? "");
  const over = signal(false);
  let helper: Running | undefined;
  /** 每开一次加一；旧的说的话不听。 */
  let round = 0;
  let count = 0;
  const send = (message: object) => void helper?.send(message);
  const receive = (m: Message) => {
    if (m.link) web.set(m as Page);
    if (m.offered) offered.set(m.offered);
    if (m.visit !== undefined) visitor.set(m.visit || say("一台设备", "A device"));
    if (m.moving !== undefined) moving.set({ ...moving(), [m.moving]: { name: m.name ?? "", at: m.at ?? 0, sending: m.sending === true } });
    if (m.moved !== undefined) {
      const { [m.moved]: _, ...rest } = moving();
      moving.set(rest);
    }
    if (m.file || m.words) got.set([{ id: ++count, from: m.from ?? "", file: m.file, size: m.size, words: m.words }, ...got()]);
    if (m.problem) toast(m.problem, true);
  };
  const open = async (address = "") => {
    const mine = ++round;
    const old = helper;
    helper = undefined;
    web.set(null);
    failed.set("");
    visitor.set("");
    await old?.stop();
    try {
      const next = await program.start<Message>("scanshare", ["stay", "", address], {
        message: (m) => mine === round && receive(m),
        end: ({ err }) => {
          if (mine !== round) return;
          helper = undefined;
          web.set(null);
          failed.set(err.trim() || say("网页意外关了", "The page closed unexpectedly"));
        },
      });
      if (mine !== round) return void next.stop();
      helper = next;
      // 换了地址，挑好的还在
      const paths = given;
      if (paths.length) send({ add: paths });
      if (text().trim()) send({ text: text() });
    } catch (error) {
      if (mine === round) failed.set((error as Error).message);
    }
  };
  let given = props.files ?? [];
  const add = (paths: string[]) => {
    if (!paths.length) return;
    given = [...new Set([...given, ...paths])];
    send({ add: paths });
  };
  const coming = () => Object.entries(moving()).filter(([, one]) => !one.sending);
  const drop = (offer: Offer) => {
    given = given.filter((path) => nameOf(path) !== offer.name);
    send({ remove: offer.id });
  };
  const pick = async () => add(await dialogs.pick({ many: true, files: true, folders: true }));
  void open();
  cleanup(() => {
    round++;
    void helper?.stop();
  });
  let typing: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    const now = text();
    clearTimeout(typing);
    typing = setTimeout(() => send({ text: now }), 300);
  });
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+o", () => void perform(pick), here);
  const another = () =>
    void Menu.popup([
      ...(web()?.others ?? []).map((one) => ({ label: `${one.address}  ${one.name}`, checked: one.address === web()?.address, onSelect: () => void open(one.address) })),
      { type: "separator" as const },
      { label: say("换一个新网址", "Make a new address"), onSelect: () => void open(web()?.address) },
    ]);

  return (
    <Desk>
      <View
        onFileDragEnter={() => over.set(true)}
        onFileDragLeave={() => over.set(false)}
        onFileDrop={({ uris }) => {
          over.set(false);
          add(uris.map(pathOf));
        }}
        style={{ flex: 1, flexDirection: "row" }}
      >
        <View style={{ width: 316, backgroundColor: accent() }}>
          <TitleBar style={{ height: 52 }} />
          <View style={{ flex: 1, paddingHorizontal: 34, paddingBottom: 26 }}>
            <Text role="header" style={{ fontSize: 26, lineHeight: 32, fontWeight: 700, color: inkOn(accent()) }}>{say("用手机相机扫一下", "Scan with your phone’s camera")}</Text>
            <View style={{ marginTop: 22, width: 248, height: 248, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF" }}>
              <If when={web()} else={<Text style={{ paddingHorizontal: 22, fontSize: 13, lineHeight: 19, textAlign: "center", color: "#1D1D1F" }}>{failed() || say("正在打开", "Opening")}</Text>}>
                {(now) => <Image src={now().picture} accessibilityLabel={say("网页的二维码", "QR code for the page")} style={{ width: QR, height: QR }} />}
              </If>
            </View>
            <Text style={{ marginTop: 18, fontSize: 13, lineHeight: 19, color: inkOn(accent()) }}>
              {visitor() ? say(`${visitor()} 已经打开了网页`, `${visitor()} opened the page`) : say("手机要和电脑在同一个 Wi-Fi。关上这个窗口，网页就没了。", "Your phone must be on the same Wi-Fi. The page is gone when you close this window.")}
            </Text>
            <View style={{ flex: 1 }} />
            <View style={{ flexDirection: "row", gap: 8 }}>
              <If when={web()} else={<If when={failed()}><Pale title={say("再试一次", "Try again")} onPress={() => void open()} /></If>}>
                <Pale title={say("复制网址", "Copy address")} onPress={() => void perform(() => copyText(web()!.link))} />
                <Pale title={say("换地址", "Change")} onPress={another} />
              </If>
            </View>
          </View>
        </View>
        <View style={{ flex: 1, backgroundColor: over() ? fade(accent(), 0.12) : "transparent" }}>
          <DeskBar title={say("给手机的", "For your phone")} note={say("拖进来也行", "You can also drop files here")}>
            <Act title={say("挑文件", "Choose files")} symbol="plus" onPress={() => perform(pick)} />
          </DeskBar>
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: 22, paddingBottom: 24, gap: 8 }}>
              <Input
                multiline
                autoCorrect={false}
                accessibilityLabel={say("给手机的文字", "Text for your phone")}
                placeholder={say("也可以写一段文字或贴一个网址，手机上马上能看到", "Or type some text or paste a link. It shows up on the phone right away")}
                value={text()}
                onChange={({ value }) => text.set(value)}
                style={{ height: 76, paddingHorizontal: 14, paddingVertical: 11, borderRadius: 14, fontSize: 14, lineHeight: 20, backgroundColor: page().water, color: page().text, placeholderColor: page().sub }}
              />
              <Each of={offered()} key={(one) => one.id}>
                {(one) => (
                  <Row symbol="doc" title={one().name} note={moving()[one().id]?.sending ? say(`正在传 ${percent(moving()[one().id]!.at)}`, `Sending ${percent(moving()[one().id]!.at)}`) : sizeText(one().size)}>
                    <Act bare symbol="xmark" title={say(`不给了，${one().name}`, `Remove ${one().name}`)} onPress={() => drop(one())} />
                  </Row>
                )}
              </Each>
              <Text role="header" style={{ marginTop: 20, marginBottom: 4, fontSize: 17, fontWeight: 700, color: page().text }}>{say("手机传来的", "From your phone")}</Text>
              <Each of={coming()} key={([id]) => id}>
                {(one) => <Row symbol="arrow.down" title={one()[1].name} note={percent(one()[1].at)} />}
              </Each>
              <Each of={got()} key={(one) => one.id}>
                {(one) => (
                  <Row symbol={one().file ? "photo.on.rectangle" : "text.alignleft"} title={one().file ? nameOf(one().file!) : one().words!} note={one().file ? sizeText(one().size ?? 0) : ""} lines={one().file ? 1 : 4}>
                    {one().file
                      ? <Act title={say("在访达里显示", "Show in Finder")} onPress={() => perform(() => program.run("scanshare", ["reveal", one().file!]))} />
                      : <Act title={say("复制", "Copy")} onPress={() => perform(() => copyText(one().words!))} />}
                  </Row>
                )}
              </Each>
              <If when={!got().length && !coming().length}>
                <Nothing symbol="iphone" title={say("还没传来东西", "Nothing yet")} note={say("在手机网页上选照片、文件，或者发一段文字。文件存到“下载”。同一个网络里的人有可能看到传的内容，密码别走这里。", "Choose photos or files on the phone’s page, or send some text. Files go to Downloads. Others on the same network might see what’s sent, so don’t send passwords this way.")} />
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

tool({
  share: { window: { title: () => say("扫码快传", "Scan to share"), width: 860, height: 600, minWidth: 720, minHeight: 540, view: (input) => <Share files={input.files} text={input.text} /> } },
  send: {
    async run() {
      const found = await selection.read();
      if (!found.files?.length && !found.text?.trim()) return toast(say("没有选中东西", "Nothing is selected"), true);
      await openCommand("share", { files: found.files, text: found.files?.length ? undefined : found.text });
    },
  },
});
