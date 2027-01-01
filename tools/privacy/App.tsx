import { ask, List, menuBar, say, searchText, tool, widget } from "atlas-sdk";
import { effect, resource } from "nsh";
import { keepBar } from "./bar";
import { Glance } from "./Glance";
import { calm, changed, clear, did, doing, follow, history, mark, now, problem, trusted, whenOf, words } from "./store";

function History() {
  const rows = resource(() => ({ n: changed() }), () => history());
  return (
    <List
      items={(rows() ?? []).filter((r) => `${r.name} ${words(r.kind)}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={rows.loading()}
      id={(r) => r.key}
      title={(r) => `${r.name} ${did(r.kind)}`}
      detail={whenOf}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索应用", "Search apps")}
      status={problem() || (now().length ? say(`${now().length} 项正在使用`, `${now().length} in use`) : say("当前没有使用", "Nothing in use"))}
      empty={searchText().trim() ? say("未找到应用", "No matching apps") : say("暂无记录。从现在开始，应用的使用情况会显示在这里", "No history yet. Use by apps from now on appears here")}
      actions={(r) => [
        trusted().includes(mark(r))
          ? { title: say(`${doing(r.kind)}时通知我`, `Notify me when it’s ${doing(r.kind)}`), run: () => trusted.set(trusted().filter((t) => t !== mark(r))) }
          : { title: say(`${doing(r.kind)}时不再通知`, `Don’t notify me when it’s ${doing(r.kind)}`), run: () => trusted.set([...trusted(), mark(r)]) },
        {
          title: say("清空记录…", "Clear history…"),
          async run() {
            if ((await ask(say("清空全部记录？此操作无法撤销", "Clear all history? This can’t be undone"), [say("清空", "Clear"), say("取消", "Cancel")])) === 0) await clear();
          },
        },
      ]}
    />
  );
}
menuBar.panel(() => <Glance />, { width: 320 });
tool({ show: { view: () => <History /> } }, () => {
  effect(() => widget.set({ rows: now().map((u) => ({ id: "show", title: u.name, note: words(u.kind) })), empty: calm() }));
  follow();
  keepBar();
});
