import { closePanel, List, program, type Running, say, searchText, tool } from "atlas-sdk";
import { cleanup, Image, resource, signal } from "nsh";
import { clickMenu, find, type MenuItem, readMenus } from "../shared/menus";
import { asking, type Icon, type News, quietLine, type Shown } from "./icons";

function Menus() {
  const found = resource(() => readMenus("menusearch"));
  return (
    <List<MenuItem>
      items={find(found()?.items ?? [], searchText()).slice(0, 300)}
      loading={found.loading()}
      id={(item) => item.path}
      title={(item) => `${item.checked ? "✓ " : ""}${item.titles.at(-1)}`}
      detail={(item) => [item.titles.slice(0, -1).join(" › "), item.keys].filter(Boolean).join("    ")}
      selectFirst={searchText() !== ""}
      placeholder={found() ? say(`搜 ${found()!.app} 的菜单`, `Search ${found()!.app} menus`) : say("搜菜单", "Search menus")}
      empty={found.error() ? String((found.error() as Error).message) : found() ? say("没有这样的菜单", "No such menu item") : ""}
      actions={(item) => (item.on ? [{ title: say("点它", "Click it"), run: async () => { closePanel(); await clickMenu("menusearch", found()!.pid, item); } }] : [])}
    />
  );
}
/** 上次看到的，下次打开先摆出来。 */
let last: Icon[] = [];
function Icons() {
  const now = signal<Shown>({ icons: last, silent: [], done: false });
  const wrong = signal("");
  const next = asking(last);
  let gone = false;
  let running: Running | undefined;
  void program.start<News>("menusearch", ["stream"], {
    message(news) {
      if (gone) return;
      now.set(next(news));
      if (now().done) last = now().icons;
    },
    end({ err }) {
      if (gone || now().done) return;
      wrong.set(err.trim() === "access" ? say("还没有权限", "Not allowed yet") : err.trim() || say("没读出来，再打开一次", "Couldn’t read the icons. Open this again"));
      now.set({ ...now(), done: true });
    },
  }).then((one) => { running = one; if (gone) void one.stop(); }, (error: Error) => { wrong.set(error.message); now.set({ ...now(), done: true }); });
  cleanup(() => { gone = true; if (!now().done) void running?.stop(); });
  return (
    <List<Icon>
      items={wrong() ? [] : find(now().icons, searchText())}
      loading={!now().done && !now().icons.length}
      id={(i) => `${i.pid} ${i.n}`}
      title={(i) => i.titles.at(-1)!}
      detail={(i) => (i.titles.length > 1 ? i.titles[0]! : "")}
      icon={(i) => <Image src={i.icon} style={{ width: 24, height: 24 }} />}
      selectFirst={searchText() !== ""}
      status={quietLine(now().silent)}
      placeholder={say("找菜单栏图标，被挡住的也在", "Find a menu bar icon, even a hidden one")}
      empty={wrong() || (now().done ? say("没有找到", "Nothing found") : "")}
      actions={(i) => [{ title: say("打开", "Open"), run: async () => { closePanel(); await program.json("menusearch", ["open", String(i.pid), String(i.n)], { seconds: 10 }); } }]}
    />
  );
}
tool({ menus: { view: () => <Menus /> }, icons: { view: () => <Icons /> } });
