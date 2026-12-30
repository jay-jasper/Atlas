// 刚删掉的位置或布局，还能拿回来，连它的快捷键一起。
import { Act, commands, page, perform, say, toast } from "atlas-sdk";
import { signal, Text, View } from "nsh";
import { keyOf, refreshKeys } from "./keys";

const gone = signal<{ id: string; title: string; back: () => Promise<unknown> } | null>(null);

/** 删掉，记住怎么拿回来。没删成是 `false`。 */
export async function dropped(id: string, title: string, remove: () => Promise<boolean>, again: () => Promise<boolean>): Promise<boolean> {
  const keys = keyOf(id)?.keys ?? "";
  if (!(await remove())) return false;
  const back = async () => {
    if (!(await again())) return toast(say("没拿回来，再按一次试试", "Couldn’t bring it back. Try again"), true);
    gone.set(null);
    // 键可能已经给了别的命令，那就留空，格子上看得到
    if (keys) await commands.setHotkey(id, keys).catch(() => false);
    await refreshKeys();
  };
  gone.set({ id, title, back });
  return true;
}

/** “删了……，撤销”那一行。没删过什么就不出现。 */
export function Gone(props: { layouts?: boolean }) {
  return (
    <If when={gone()?.id.startsWith("layout-") === (props.layouts === true) ? gone() : null}>
      {(one) => (
        <View role="status" style={{ paddingLeft: 12, paddingRight: 6, paddingVertical: 6, gap: 8, borderRadius: 10, flexDirection: "row", alignItems: "center", backgroundColor: page().selected }}>
          <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().text }}>{say(`删了“${one().title}”`, `Deleted ${one().title}`)}</Text>
          <Act strong title={say("撤销", "Undo")} onPress={() => perform(one().back)} />
        </View>
      )}
    </If>
  );
}
