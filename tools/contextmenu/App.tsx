import { beforeLeaving, colors, Form, program, say, setChrome, setting, toast, Toggle, tool } from "atlas-sdk";
import { signal, Text } from "nsh";

interface Item {
  id: string;
  name: string;
  on: boolean;
}
const terminal = () => setting<string>("terminal") ?? "com.apple.Terminal";
/** 交给别的工具的那几项，工具没装就用不了。 */
const needs = (): Record<string, string> => ({
  look: say("压缩包", "Archives"), pack: say("压缩包", "Archives"), imgsmall: say("图片压缩", "Image compressor"), imgconvert: say("图片转换", "Image converter"),
  rename: say("批量改名", "Batch rename"), pdf: say("PDF 工具", "PDF tools"), vidsmall: say("视频压缩", "Video compressor"),
});

function Items() {
  const items = signal<Item[]>([]);
  const load = async () => {
    items.set(await program.json<Item[]>("contextmenu", ["list", terminal()]));
    // 换过终端的话，开着的那条也要换
    if (items().find((i) => i.id === "terminal")?.on) await program.json("contextmenu", ["set", "terminal", "on", terminal()]);
  };
  void load();
  setChrome({ search: false, title: say("右键菜单里放什么", "Choose menu items") });
  const change = async (item: Item, on: boolean) => {
    try {
      const now = await program.json<boolean>("contextmenu", ["set", item.id, on ? "on" : "off", terminal()]);
      items.set(items().map((i) => (i.id === item.id ? { ...i, on: now } : i)));
    } catch (error) {
      toast((error as Error).message, true);
    }
  };
  return (
    <Form>
      <Text style={{ fontSize: 13, lineHeight: 20, color: colors().sub }}>
        {say("打开的会出现在访达右键的“快速操作”或“服务”里，要先选中一个文件或文件夹。刚打开的可能要等几秒才出现", "These appear under Quick Actions or Services when you right-click a file or folder in Finder. New ones can take a few seconds to show up")}
      </Text>
      <Each of={items()} key={(item) => item.id}>
        {(item) => <Toggle label={item().name} note={needs()[item().id] ? say(`要先装“${needs()[item().id]}”`, `Needs “${needs()[item().id]}” installed`) : undefined} value={item().on} onChange={(on) => change(item(), on)} />}
      </Each>
    </Form>
  );
}
// 工具没了，菜单里的几条就是死的，先拿掉
beforeLeaving(async () => {
  for (const item of (await program.json<Item[]>("contextmenu", ["list", ""])).filter((i) => i.on)) await program.json("contextmenu", ["set", item.id, "off", ""]);
});
tool({ items: { view: () => <Items /> } });
