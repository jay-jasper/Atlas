import { AppsSetting, beforeLeaving, colors, look, fade, program, say, setChrome, setting, Symbol, toast, Toggle, tool } from "atlas-sdk";
import { effect, type JSX, Scroll, signal, Text, untracked, View } from "nsh";

interface Item {
  id: string;
  name: string;
  on: boolean;
}
const items = signal<Item[]>([]);
const wishes = () => JSON.stringify({ terminal: setting<string>("terminal") ?? "com.apple.Terminal", apps: setting<string[]>("apps") ?? [] });
let last: Promise<unknown> = Promise.resolve();
/** 一件一件做：连着点几个开关，不会两边同时写“服务”文件夹。 */
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const next = last.then(job);
  last = next.catch(() => {});
  return next;
}
/** 读有哪些、开着哪些。换了终端、加减了应用，程序会顺手把放着的改对。 */
const load = () => inTurn(async () => items.set(await program.json<Item[]>("contextmenu", ["list", wishes()]))).catch((error: Error) => toast(error.message, true));

/** 每一项的图，和要先装哪个工具才能用。 */
const about = (): Record<string, { symbol: string; needs?: string }> => ({
  newtxt: { symbol: "doc.badge.plus" }, newmd: { symbol: "text.badge.plus" }, path: { symbol: "folder" }, name: { symbol: "tag" }, terminal: { symbol: "terminal" },
  phone: { symbol: "iphone", needs: say("扫码快传", "Scan to share") },
  look: { symbol: "eye", needs: say("压缩包", "Archives") }, pack: { symbol: "archivebox", needs: say("压缩包", "Archives") },
  imgsmall: { symbol: "arrow.down.right.and.arrow.up.left", needs: say("图片处理", "Image tools") }, imgconvert: { symbol: "photo", needs: say("图片处理", "Image tools") },
  rename: { symbol: "character.cursor.ibeam", needs: say("批量改名", "Batch rename") }, pdf: { symbol: "doc.richtext", needs: say("PDF 工具", "PDF tools") }, video: { symbol: "film", needs: say("视频处理", "Video tools") },
});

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
  setChrome({ search: false, title: say("右键菜单里放什么", "Choose menu items") });
  const change = async (item: Item, on: boolean) => {
    try {
      const now = await inTurn(() => program.json<boolean>("contextmenu", ["set", item.id, on ? "on" : "off", wishes()]));
      items.set(items().map((i) => (i.id === item.id ? { ...i, on: now } : i)));
    } catch (error) {
      toast((error as Error).message, true);
      void load();
    }
  };
  const Rows = (props: { of: Item[] }) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
      <Each of={props.of} key={(item) => item.id}>
        {(item) => {
          const needs = () => about()[item().id]?.needs;
          return <Row symbol={about()[item().id]?.symbol ?? "circle"} label={item().name} note={needs() && say(`要先装“${needs()}”`, `Needs “${needs()}”`)} value={item().on} onChange={(on) => change(item(), on)} />;
        }}
      </Each>
    </View>
  );
  const plain = (item: Item) => !about()[item.id]?.needs;
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 22, paddingTop: 16, paddingBottom: 24, gap: 24 }}>
        <Group title={say("新建、复制、打开", "Create, copy and open")} note={say("选中文件或文件夹再点右键，在“快速操作”或“服务”里。刚打开的要等几秒才出现", "Right-click a file or folder and look in Quick Actions or Services. New ones take a few seconds to show up")}>
          <Rows of={items().filter(plain)} />
        </Group>
        <Group title={say("用这些应用打开", "Open in these apps")} note={say("每加一个，右键里就多一条“用它打开”。去掉就没了", "Each app you add gets its own “Open in” item. Remove it here and the item goes too")}>
          <AppsSetting id="apps" label={say("用这些应用打开", "Open in these apps")} />
        </Group>
        <Group title={say("交给 Atlas 里别的工具", "Hand over to other Atlas tools")} note={say("右键选中的文件，直接在那个工具里打开", "Opens the files you right-clicked in that tool")}>
          <Rows of={items().filter((item) => !plain(item))} />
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
beforeLeaving(() => inTurn(() => program.json("contextmenu", ["clear"])));
tool({ items: { view: () => <Items /> } }, followWishes);
