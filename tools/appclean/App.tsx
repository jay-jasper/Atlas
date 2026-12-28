import { ask, colors, List, openCommand, program, say, searchText, setChrome, toast, tool } from "atlas-sdk";
import { effect, Image, resource, Scroll, signal, Text, View } from "nsh";
import { Check } from "../shared/Controls";
import { sizeText } from "../shared/units";

interface App {
  path: string;
  name: string;
  size: number;
  running: boolean;
  used?: number;
}
interface Item {
  path: string;
  why: string;
  /** 认得准。不准的默认不勾。 */
  sure: boolean;
  size: number;
  admin: boolean;
}
const icons = signal<Record<string, string>>({});
function Icon(props: { path: string }) {
  if (icons()[props.path] === undefined) void program.json<string>("appclean", ["icon", props.path]).then((src) => icons.set({ ...icons(), [props.path]: src }));
  return <Image src={icons()[props.path] ?? ""} style={{ width: 24, height: 24 }} accessibilityLabel="" />;
}
const ago = (at?: number) => {
  if (!at) return "";
  const days = Math.floor((Date.now() - at) / 86_400_000);
  return days < 1 ? say("今天用过", "used today") : days < 60 ? say(`${days} 天前用过`, `used ${days} d ago`) : say(`${Math.round(days / 30)} 个月没用`, `unused for ${Math.round(days / 30)} mo`);
};
async function undo(): Promise<void> {
  const done = await program.json<{ back: number; failed: string[] }>("appclean", ["undo"], { seconds: 300 });
  toast(done.failed.length ? say(`放回 ${done.back} 项，${done.failed.length} 项已经不在废纸篓里`, `Put back ${done.back}. ${done.failed.length} are no longer in the Trash`) : say("都放回去了", "Everything is back"), done.failed.length > 0);
}
function Apps() {
  const apps = resource(() => program.json<App[]>("appclean", ["apps"], { seconds: 60 }));
  const can = resource(() => program.json<boolean>("appclean", ["canundo"]));
  return (
    <List
      items={(apps() ?? []).filter((a) => a.name.toLowerCase().includes(searchText().trim().toLowerCase())).sort((a, b) => b.size - a.size)}
      loading={apps.loading()}
      id={(a) => a.path}
      title={(a) => a.name}
      icon={(a) => <Icon path={a.path} />}
      detail={(a) => [a.running ? say("开着", "open") : ago(a.used), sizeText(a.size)].filter(Boolean).join(say("，", ", "))}
      selectFirst={searchText() !== ""}
      placeholder={say("找要卸载的应用", "Find an app to uninstall")}
      status={say("系统自带的应用不在这里", "Apps that came with macOS aren’t listed")}
      empty={apps.error() ? String((apps.error() as Error).message) : say("没有找到", "Nothing found")}
      actions={(a) => [{ title: say("看看要卸掉什么", "See what will be removed"), run: () => openCommand("plan", { id: a.path, text: a.name }) }, { title: say("在访达里显示", "Show in Finder"), run: () => program.json("appclean", ["reveal", a.path]) }]}
      always={can() ? [{ title: say("撤销上次卸载", "Undo the last uninstall"), run: undo }] : []}
    />
  );
}
function Plan(props: { path: string; name: string }) {
  const items = signal<Item[] | null>(null);
  const picked = signal<Record<string, boolean>>({});
  const problem = signal("");
  program.json<Item[]>("appclean", ["plan", props.path], { seconds: 60 }).then((all) => (picked.set(Object.fromEntries(all.map((i) => [i.path, i.sure]))), items.set(all)), (error: Error) => problem.set(error.message));
  const chosen = () => (items() ?? []).filter((i) => picked()[i.path]);
  const total = () => chosen().reduce((sum, i) => sum + i.size, 0);
  const go = async () => {
    const some = chosen();
    if ((await ask(say(`卸载“${props.name}”，把 ${some.length} 项（${sizeText(total())}）移到废纸篓？它开着的话会先退出`, `Uninstall “${props.name}” and move ${some.length} items (${sizeText(total())}) to the Trash? It will quit first if it’s open`), [say("卸载", "Uninstall"), say("取消", "Cancel")])) !== 0) return;
    const done = await program.json<{ moved: string[]; failed: string[]; gone: boolean }>("appclean", ["remove"], { input: JSON.stringify(some.map((i) => i.path)), seconds: 300 });
    if (!done.gone) toast(say(`“${props.name}”没有卸掉`, `“${props.name}” wasn’t removed`), true);
    else if (done.failed.length) toast(say(`应用卸了，还有 ${done.failed.length} 项系统不让动`, `The app is gone, but macOS protected ${done.failed.length} items`), true);
    else toast(say(`“${props.name}”卸载好了，都在废纸篓里，可以撤销`, `“${props.name}” is uninstalled. It’s all in the Trash and can be undone`));
    if (done.failed.length) items.set((items() ?? []).filter((i) => !done.moved.includes(i.path)));
    else await openCommand("apps");
  };
  effect(() => setChrome({ search: false, title: say(`卸载 ${props.name}`, `Uninstall ${props.name}`), status: problem() || (items() ? say(`选了 ${chosen().length} 项，${sizeText(total())}`, `${chosen().length} selected, ${sizeText(total())}`) : say("正在找它留下的东西", "Looking for what it left behind")), actions: chosen().length ? [{ title: say("卸载", "Uninstall"), shortcut: "mod+enter", run: go }] : [] }));
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 16, gap: 2 }}>
        <Each of={items() ?? []} key={(i) => i.path}>
          {(item) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 }}>
              <Check on={picked()[item().path] ?? false} label={item().path} onChange={(on) => picked.set({ ...picked(), [item().path]: on })} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13, color: colors().text, numberOfLines: 1 }}>{item().path.replace(/^\/Users\/[^/]+/, "~")}</Text>
                <Text style={{ fontSize: 12, color: colors().sub }}>{[item().why, item().admin ? say("要管理员密码", "needs an admin password") : ""].filter(Boolean).join(say("，", ", "))}</Text>
              </View>
              <Text style={{ fontSize: 12, color: colors().sub }}>{sizeText(item().size)}</Text>
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}
tool({ apps: { view: () => <Apps /> }, plan: { view: (input) => <Plan path={input.id ?? ""} name={input.text ?? ""} /> }, undo: { run: undo } });
