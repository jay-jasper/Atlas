import { closePanel, List, openCommand, program, type Running, say, searchText, setting, toast, tool } from "atlas-sdk";
import { effect, signal } from "nsh";
import { saved } from "../shared/saved";

interface Space {
  id: number;
  /** 起的名字记在它下面，重启以后也对得上。 */
  key: string;
  number: number;
  app: string;
  /** 全屏的应用占一个。 */
  full: boolean;
}
const spaces = signal<Space[]>([]);
const now = signal(0);
const names = saved<Record<string, string>>("names", {});
let helper: Running | undefined;

const plain = (one: Space) => (one.full ? one.app || say("全屏应用", "Full screen app") : say(`桌面 ${one.number}`, `Desktop ${one.number}`));
const titleOf = (one: Space) => names()[one.key] || plain(one);
const send = async (message: unknown) => {
  if (!helper) return toast(say("还没准备好，再试一次", "Not ready yet. Try again"), true);
  await helper.send(message);
};

function Show() {
  void helper?.send({ look: true });
  const words = () => searchText().trim().toLowerCase();
  return (
    <List
      items={spaces().filter((one) => `${titleOf(one)} ${plain(one)} ${one.number || ""}`.toLowerCase().includes(words()))}
      id={(one) => String(one.id)}
      title={titleOf}
      detail={(one) => [one.id === now() ? say("现在在这", "You’re here") : "", names()[one.key] || one.full ? (one.full ? say("全屏", "Full screen") : plain(one)) : ""].filter(Boolean).join("  ")}
      selectFirst={words() !== ""}
      placeholder={say("去哪个桌面：名字、编号", "Go to a desktop by name or number")}
      empty={say("没有找到", "Nothing found")}
      actions={(one) => [
        { title: say("切过去", "Switch"), run: async () => { closePanel(); await send({ go: one.id }); } },
        { title: say("起个名字", "Rename"), shortcut: "mod+e", run: () => openCommand("name", { id: one.key }) },
      ]}
    />
  );
}
/** 在搜索框里打名字，回车就好。 */
function Name(props: { of?: string }) {
  const one = () => spaces().find((space) => (props.of ? space.key === props.of : space.id === now()));
  const words = () => searchText().trim();
  const save = async (name: string) => {
    const { [one()!.key]: _, ...rest } = names();
    await names.set(name ? { ...rest, [one()!.key]: name } : rest);
    await helper?.send({ names: names() });
    toast(name ? say(`叫“${name}”了`, `Now called “${name}”`) : say("改回原来的叫法", "Back to its own name"));
    closePanel();
  };
  return (
    <List
      items={one() && words() ? [words()] : []}
      id={(name) => name}
      title={(name) => say(`叫它“${name}”`, `Call it “${name}”`)}
      selectFirst
      placeholder={one() ? say(`给“${titleOf(one()!)}”起个名字`, `Name “${titleOf(one()!)}”`) : ""}
      empty={one() ? say("在上面打名字，例如“写代码”“开会”", "Type a name above, like “Code” or “Meetings”") : say("找不到这个桌面", "This desktop is gone")}
      actions={(name) => [{ title: say("就叫这个", "Use this name"), run: () => save(name) }]}
      always={one() && names()[one()!.key] ? [{ title: say("不要名字了", "Remove the name"), run: () => save("") }] : []}
    />
  );
}
tool(
  {
    list: { view: () => <Show /> },
    left: { run: () => send({ move: "left" }) },
    right: { run: () => send({ move: "right" }) },
    back: { run: () => send({ move: "back" }) },
    name: { view: (input) => <Name of={input.id} /> },
  },
  async () => {
    await names.ready;
    helper = await program.start<{ spaces?: Space[]; now?: number; problem?: string }>("spaces", ["stay"], {
      message(m) {
        if (m.problem) toast(m.problem, true);
        if (m.spaces) spaces.set(m.spaces);
        if (m.now !== undefined) now.set(m.now);
      },
      end: ({ err }) => { if (err.trim()) toast(err.trim(), true); },
      keep: true,
      first: () => ({ names: names(), bar: setting<boolean>("bar") === true }),
    });
    effect(() => void helper?.send({ bar: setting<boolean>("bar") === true }));
  },
);
