import { AppsSetting, beforeLeaving, call, colors, fade, look, type MenuItem, menus, say, setChrome, setting, Symbol, toast, Toggle, tool } from "atlas-sdk";
import { effect, type JSX, platform, Scroll, signal, Text, untracked, View } from "nsh";

const mac = platform.os !== "windows";
interface Item extends Omit<MenuItem, "title"> {
  name: string;
  symbol: string;
  /** 要先装哪个工具才能用。 */
  needs?: string;
}
const fixed = (): Item[] => {
  const [archives, images] = [say("压缩包", "Archives"), say("图片处理", "Image tools")];
  const blank = say("未命名", "Untitled");
  return [
    { id: "newtxt", name: say("新建文本文件", "New Text File"), icon: "NSTouchBarComposeTemplate", symbol: "doc.badge.plus", action: { create: "txt", name: blank } },
    { id: "newmd", name: say("新建 Markdown 文件", "New Markdown File"), icon: "NSTouchBarAddDetailTemplate", symbol: "text.badge.plus", action: { create: "md", name: blank } },
    { id: "path", name: say("复制路径", "Copy Path"), icon: "NSTouchBarFolderTemplate", symbol: "folder", action: { copy: "path" } },
    { id: "name", name: say("复制文件名", "Copy File Name"), icon: "NSTouchBarTagIconTemplate", symbol: "tag", action: { copy: "name" } },
    { id: "terminal", name: say("在终端中打开", "Open in Terminal"), icon: "NSTouchBarTextBoxTemplate", symbol: "terminal", action: { open: setting<string>("terminal") ?? (mac ? "com.apple.Terminal" : "wt.exe"), folder: true } },
    // 链接只能打开有界面的命令，所以是 `share`，不是直接做事的 `send`
    { id: "phone", name: say("发送到手机", "Send to Phone"), icon: "NSTouchBarSendTemplate", symbol: "iphone", needs: say("扫码快传", "Scan to share"), action: { command: "atlas.scanshare/share" } },
    { id: "look", name: say("查看压缩包内容", "View Archive Contents"), on: "archive", icon: "NSTouchBarQuickLookTemplate", symbol: "eye", needs: archives, action: { command: "atlas.archive/look" } },
    { id: "pack", name: say("压缩为归档文件", "Create Archive"), icon: "NSTouchBarDownloadTemplate", symbol: "archivebox", needs: archives, action: { command: "atlas.archive/pack" } },
    { id: "imgsmall", name: say("压缩图片", "Compress Images"), on: "image", icon: "NSTouchBarExitFullScreenTemplate", symbol: "arrow.down.right.and.arrow.up.left", needs: images, action: { command: "atlas.images/shrink" } },
    { id: "imgconvert", name: say("转换图片", "Convert Images"), on: "image", icon: "NSTouchBarRefreshTemplate", symbol: "photo", needs: images, action: { command: "atlas.images/convert" } },
    { id: "rename", name: say("批量改名", "Rename Files"), icon: "NSTouchBarTextListTemplate", symbol: "character.cursor.ibeam", needs: say("批量改名", "Batch rename"), action: { command: "atlas.rename/names" } },
    { id: "pdf", name: say("PDF 工具", "PDF Tools"), on: "pdf", icon: "NSTouchBarBookmarksTemplate", symbol: "doc.richtext", needs: say("PDF 工具", "PDF tools"), action: { command: "atlas.pdf/edit" } },
    { id: "video", name: say("压缩视频", "Compress Videos"), on: "movie", icon: "NSTouchBarCommunicationVideoTemplate", symbol: "film", needs: say("视频处理", "Video tools"), action: { command: "atlas.video/shrink" } },
  ];
};
/** 用户加的应用，每个一项，加了就放着。 */
const OPENER = "open.";
async function openers(): Promise<MenuItem[]> {
  const chosen = await call<{ id: string; name: string }[]>("settings.apps", { id: "apps" });
  return chosen.map(({ id, name }) => ({ id: OPENER + id, title: say(`用“${name}”打开`, `Open in ${name}`), icon: "NSTouchBarOpenInBrowserTemplate", action: { open: id } }));
}
const itemOf = ({ name, symbol: _, needs: __, ...item }: Item): MenuItem => ({ ...item, title: name });
/** 放着的编号。以系统里真的有的为准：用户也能在系统设置里删。 */
const placed = signal<string[]>([]);
const wishes = () => JSON.stringify([setting<string>("terminal"), setting<string[]>("apps"), look().language]);
let last: Promise<unknown> = Promise.resolve();
/** 一件一件做：连着点几个开关，后一次看得到前一次放好的。 */
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const next = last.then(job);
  last = next.catch(() => {});
  return next;
}
/** 照用户现在定的收拾一遍：换了终端、换了语言的重写，加了的应用放上，去掉的拿走。`flip` 是刚点的那一项。 */
const tidy = (flip?: { id: string; on: boolean }) => inTurn(async () => {
  const [now, more] = await Promise.all([menus.list(), openers()]);
  const on = (id: string) => (id === flip?.id ? flip.on : now.includes(id));
  const want = [...fixed().filter((item) => on(item.id)).map(itemOf), ...more];
  // 什么都没放、也不用放时不去要权限
  placed.set(want.length || now.length ? await menus.install(want) : []);
});
const load = () => tidy().catch((error: Error) => toast(error.message, true));

const Group = (props: { title: string; note: string; children?: JSX.Element }) => (
  <View style={{ gap: 9 }}>
    <View style={{ gap: 2 }}>
      <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: colors().text }}>{props.title}</Text>
      <Text style={{ fontSize: 12, lineHeight: 17, color: colors().sub }}>{props.note}</Text>
    </View>
    {props.children}
  </View>
);
function Row(props: { symbol: string; label: string; note?: string; value: boolean; onChange: (on: boolean) => unknown }) {
  return (
    <View style={{ width: "50%", minHeight: 46, paddingVertical: 6, paddingRight: 28, gap: 11, flexDirection: "row", alignItems: "center" }}>
      <View style={{ width: 28, height: 28, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: fade(look().accent, 0.14) }}><Symbol name={props.symbol} size={14} color={look().accent} /></View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ fontSize: 13, numberOfLines: 1, color: colors().text }}>{props.label}</Text>
        <If when={props.note}>{(note) => <Text style={{ fontSize: 12, lineHeight: 16, color: colors().sub }}>{note()}</Text>}</If>
      </View>
      <Toggle bare label={props.label} value={props.value} onChange={(on) => void props.onChange(on)} />
    </View>
  );
}

function Items() {
  void load();
  setChrome({ search: false, title: say("选择右键菜单项", "Choose menu items") });
  const change = async (item: Item, on: boolean) => {
    try {
      await tidy({ id: item.id, on });
      if (on && !placed().includes(item.id)) toast(say("未安装此终端，请在设置中选择其他终端", "That terminal app isn’t installed. Choose another in settings"), true);
    } catch (error) {
      toast((error as Error).message, true);
      placed.set(await menus.list());
    }
  };
  const Rows = (props: { of: Item[] }) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
      <Each of={props.of} key={(item) => item.id}>
        {(item) => <Row symbol={item().symbol} label={item().name} note={item().needs && say(`需要安装“${item().needs}”`, `Needs “${item().needs}” installed`)} value={placed().includes(item().id)} onChange={(on) => change(item(), on)} />}
      </Each>
    </View>
  );
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 22, paddingTop: 16, paddingBottom: 24, gap: 24 }}>
        <Group title={say("新建、复制、打开", "Create, copy and open")} note={!mac ? say("右键点击文件或文件夹即可看到。在 Windows 11 上需先选择“显示更多选项”。", "Right-click a file or folder. On Windows 11, choose Show more options first.") : say("右键点击文件或文件夹，在“快速操作”或“服务”中查看。新打开的项目需要几秒才会出现。", "Right-click a file or folder and look in Quick Actions or Services. New items take a few seconds to appear.")}>
          <Rows of={fixed().filter((item) => !item.needs)} />
        </Group>
        <Group title={say("用以下应用打开", "Open in these apps")} note={say("每添加一个应用，右键菜单中就会增加一个“打开”菜单项。移除应用后，菜单项也会移除。", "Each app you add gets its own “Open in” item. Removing the app here removes the item too.")}>
          <AppsSetting id="apps" label={say("用以下应用打开", "Open in these apps")} />
        </Group>
        <Group title={say("用其他 Atlas 工具处理", "Open in other Atlas tools")} note={say("在对应的工具中直接打开右键点击的文件", "Opens the files you right-clicked in that tool")}>
          <Rows of={fixed().filter((item) => item.needs)} />
        </Group>
      </View>
    </Scroll>
  );
}

function followWishes(): void {
  let before = wishes();
  effect(() => {
    const now = wishes();
    if (now !== before) untracked(() => void load());
    before = now;
  });
}

// 工具没了，菜单里的几条就是死的，先拿掉
beforeLeaving(() => inTurn(menus.clear));
tool({ items: { view: () => <Items /> } }, followWishes);
