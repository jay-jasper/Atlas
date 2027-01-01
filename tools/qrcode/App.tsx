import { clipboard, colors, copyText, files, keep, List, openCommand, openLink, release, say, screen, searchText, setChrome, setSearchText, toast, tool, vision } from "atlas-sdk";
import { effect, Image, signal, Text, View } from "nsh";

const MOST = 1200;
/** 存出去、复制的画大一点。 */
const BIG = 1024;
const codes = signal<string[]>([]);
const isLink = (text: string) => /^https?:\/\/[^\s]+$/i.test(text);

function Make(props: { text?: string }) {
  const image = signal<string | null>(null);
  const problem = signal("");
  if (props.text) setSearchText(props.text.trim());
  const text = () => searchText() || props.text?.trim() || "";
  let round = 0;
  effect(() => {
    const now = text();
    const mine = ++round;
    if (!now) return image.set(null);
    if (new TextEncoder().encode(now).length > MOST) return problem.set(say("内容太长，不易扫描。可以改用网址。", "Too long to scan well. Try a link instead."));
    vision.showCode(now).then(
      (made) => mine === round && (image.set(made), problem.set("")),
      (error: Error) => mine === round && problem.set(error.message),
    );
  });
  effect(() =>
    setChrome({
      placeholder: say("网址或一段文字", "A link or some text"),
      actions: image() && text() && !problem() ? [
        { title: say("复制图片", "Copy image"), run: async () => { await clipboard.write({ image: (await vision.makeCode(text(), BIG)).path }); toast(say("已复制", "Copied")); } },
        { title: say("保存到“下载”文件夹", "Save to Downloads"), shortcut: "mod+s", run: async () => files.reveal(await keep(await vision.makeCode(text(), BIG), `~/Downloads/${say("二维码", "QR code")}.png`)) },
      ] : [],
    }),
  );
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }}>
      <If when={!problem() && image() && text()} else={<Text style={{ fontSize: 13, color: colors().sub }}>{problem() || say("输入内容后显示二维码", "Type something to see its QR code")}</Text>}>
        <Image src={image()!} accessibilityLabel={say("二维码", "QR code")} style={{ width: 240, height: 240, borderRadius: 8 }} />
      </If>
    </View>
  );
}

function Codes() {
  return (
    <List
      items={codes().map((text, i) => ({ text, id: `${i}` }))}
      id={(code) => code.id}
      title={(code) => code.text}
      text={(code) => code.text}
      selectFirst={false}
      empty=""
      actions={(code) => [
        { title: say("复制", "Copy"), run: () => copyText(code.text) },
        // 网址先看清楚，用户自己决定开不开
        ...(isLink(code.text) ? [{ title: say("打开网址", "Open link"), shortcut: "mod+enter", run: () => openLink(code.text) }] : []),
      ]}
    />
  );
}

tool({
  make: { view: (input) => (input.id === "codes" ? <Codes /> : <Make text={input.text} />) },
  scan: {
    async run() {
      const shot = await screen.pick();
      if (!shot) return;
      const found = await vision.codes(shot).finally(() => release(shot));
      if (!found.length) return toast(say("所选区域没有识别到二维码", "No QR code found in that area"), true);
      codes.set(found);
      openCommand("make", { id: "codes" });
    },
  },
});
