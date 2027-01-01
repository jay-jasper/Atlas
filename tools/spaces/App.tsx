import { closePanel, List, menuBar, openCommand, say, searchText, toast, tool } from "atlas-sdk";
import { effect } from "nsh";
import { barNow, menuOf } from "./bar";
import { detailOf, go, look, names, now, plain, titleOf, trouble, watch } from "./desks";
import { Glance } from "./Glance";

const desks = () => now()?.spaces ?? [];

function Show() {
  void look();
  const words = () => searchText().trim().toLowerCase();
  return (
    <List
      items={desks().filter((one) => `${titleOf(one)} ${plain(one)} ${one.number || ""}`.toLowerCase().includes(words()))}
      id={(one) => String(one.id)}
      title={(one) => titleOf(one)}
      detail={detailOf}
      selectFirst={words() !== ""}
      placeholder={say("输入桌面名称或编号", "Desktop name or number")}
      empty={trouble() || (now() ? say("没有找到", "Nothing found") : say("正在读取…", "Loading…"))}
      actions={(one) => [
        { title: say("切换", "Switch"), run: async () => { closePanel(); await go(one.id); } },
        { title: say("命名…", "Rename…"), shortcut: "mod+e", run: () => openCommand("name", { id: one.key }) },
      ]}
    />
  );
}
/** 在搜索框里打名字，回车就好。 */
function Name(props: { of?: string }) {
  void look();
  const one = () => desks().find((space) => (props.of ? space.key === props.of : space.id === now()?.now));
  const words = () => searchText().trim();
  const save = async (key: string, name: string) => {
    const { [key]: _, ...rest } = names();
    await names.set(name ? { ...rest, [key]: name } : rest);
    toast(name ? say(`已命名为“${name}”`, `Renamed to “${name}”`) : say("已恢复默认名称", "Default name restored"));
    closePanel();
  };
  return (
    <List
      items={one() && words() ? [words()] : []}
      id={(name) => name}
      title={(name) => say(`命名为“${name}”`, `Name it “${name}”`)}
      selectFirst
      placeholder={one() ? say(`为“${titleOf(one()!)}”命名`, `Name “${titleOf(one()!)}”`) : ""}
      empty={one() ? say("在上方输入名称，例如“写代码”“开会”", "Type a name above, like “Code” or “Meetings”") : trouble() || (now() ? say("找不到这个桌面", "Couldn’t find this desktop") : say("正在读取…", "Loading…"))}
      actions={(name) => [{ title: say("使用此名称", "Use this name"), run: () => save(one()!.key, name) }]}
      always={one() && names()[one()!.key] ? [{ title: say("移除名称", "Remove name"), run: () => save(one()!.key, "") }] : []}
    />
  );
}

/** 等右键菜单收起来再切。 */
const FADE_MS = 150;
menuBar.panel(() => <Glance />, { width: 280 });
menuBar.onItem(async (id) => {
  await new Promise((done) => setTimeout(done, FADE_MS));
  await go(Number(id.slice("go ".length)));
});

tool(
  {
    list: { view: () => <Show /> },
    left: { run: () => go("left") },
    right: { run: () => go("right") },
    back: { run: () => go("back") },
    name: { view: (input) => <Name of={input.id} /> },
  },
  () => {
    void watch();
    // 名字读好了再写，免得先闪一下编号；读不到名字也照样写编号
    void names.ready.catch(() => {}).then(() => {
      effect(() => { if (menuBar.on()) menuBar.set(barNow(now(), names(), trouble())); });
      effect(() => { if (menuBar.on()) menuBar.menu(menuOf(now(), names())); });
    });
  },
);
