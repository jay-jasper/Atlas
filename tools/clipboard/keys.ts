// 置顶的能有自己的快捷键：按一下就贴。每条是一条自己加的命令，名字就是这一条的名字。
import { commands, say, toast } from "atlas-sdk";
import { paste } from "./actions";
import { byId, type Item } from "./history";
import { titleOf } from "./look";

const START = "paste-";
export const keyOf = (id: string) => START + id;

/** 换这一条的快捷键，空的是去掉。 */
export async function setKey(item: Item, keys: string): Promise<boolean> {
  if (!keys) return commands.delete(keyOf(item.id));
  // 像密钥的，`titleOf` 已经打了码
  return (await commands.save({ id: keyOf(item.id), title: say(`粘贴“${titleOf(item).slice(0, 24)}”`, `Paste “${titleOf(item).slice(0, 24)}”`) })) && commands.setHotkey(keyOf(item.id), keys);
}
export const hasKey = async (id: string) => (await commands.hotkeys()).some((one) => one.id === keyOf(id));
/** 不再置顶、改了名，跟着变。 */
export const dropKey = async (id: string) => void ((await hasKey(id)) && (await commands.delete(keyOf(id))));
export async function renameKey(item: Item): Promise<void> {
  const now = (await commands.hotkeys()).find((one) => one.id === keyOf(item.id));
  if (now) await setKey(item, now.keys);
}

/** 按了快捷键。 */
export async function pasteKept(command: string): Promise<void> {
  if (!command.startsWith(START)) return;
  const item = await byId(command.slice(START.length));
  if (item) return paste({ id: item.id }, item);
  toast(say("此条内容已删除，快捷键已一并移除", "That item is gone, so its shortcut was removed"), true);
  await commands.delete(command);
}
