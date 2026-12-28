import { copyText, List, program, type Running, say, searchText, tool } from "atlas-sdk";
import { cleanup, signal } from "nsh";

interface App {
  path: string;
  name: string;
  version: string;
  newer: boolean;
  /** 查到的版本，没查到就没有。 */
  found?: string;
  from?: string;
  go?: { open?: string; launch?: string; copy?: string };
}
function Show() {
  const apps = signal<App[]>([]);
  const count = signal(0);
  const done = signal(false);
  const problem = signal("");
  let helper: Running | undefined;
  let gone = false;
  const load = async () => {
    void helper?.stop();
    apps.set([]);
    done.set(false);
    const one = await program.start<{ app?: App; count?: number; done?: boolean }>("updates", [], {
      message(m) {
        if (m.count !== undefined) count.set(m.count);
        else if (m.app) apps.set([...apps(), m.app]);
        else done.set(true);
      },
      end({ err }) { done.set(true); problem.set(err.trim()); },
    });
    if (gone) void one.stop();
    else helper = one;
  };
  void load();
  cleanup(() => { gone = true; void helper?.stop(); });
  const order = (a: App) => (a.newer ? 0 : a.found ? 2 : 1);
  const newer = () => apps().filter((a) => a.newer).length;
  return (
    <List
      items={apps().filter((a) => a.name.toLowerCase().includes(searchText().trim().toLowerCase())).sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name))}
      loading={apps().length === 0 && !done()}
      id={(a) => a.path}
      title={(a) => a.name}
      detail={(a) => (a.newer ? say(`${a.version} 可以更新到 ${a.found}，来自${a.from}`, `${a.version} can go to ${a.found}, from ${a.from}`) : a.found ? say(`${a.version}，${a.from}上没有更新的`, `${a.version}, nothing newer in ${a.from}`) : say(`${a.version}，查不到新版本的消息`, `${a.version}, no source to check`))}
      selectFirst={searchText() !== ""}
      placeholder={say("找应用", "Find an app")}
      status={problem() || (done() ? say(`${newer()} 个有新版本`, `${newer()} have a newer version`) : say(`正在查，${apps().length} / ${count()}`, `Checking ${apps().length} of ${count()}`))}
      empty={say("没有找到", "Nothing found")}
      actions={(a) =>
        a.go?.copy
          ? [{ title: say("复制更新命令", "Copy the update command"), run: () => copyText(a.go!.copy!) }]
          : a.go?.open
            ? [{ title: a.from === "App Store" ? say("在 App Store 里打开", "Open in the App Store") : say("打开它的网站", "Open its website"), run: () => program.run("updates", ["open", "open", a.go!.open!]) }]
            : a.path.startsWith("brew:") ? [] : [{ title: a.newer ? say("打开它，让它自己更新", "Open it so it can update itself") : say("打开", "Open"), run: () => program.run("updates", ["open", "launch", a.path]) }]
      }
      always={done() ? [{ title: say("再查一遍", "Check again"), shortcut: "mod+r", run: load }] : []}
    />
  );
}
tool({ show: { view: () => <Show /> } });
