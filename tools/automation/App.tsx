import { List, openWindow, perform, say, searchText, tool, widget } from "atlas-sdk";
import { effect } from "nsh";
import { arrive, Board } from "./Board";
import { because, choose, current, manual, sceneOf, scenes, startScenes } from "./director";
import { byId, log, once, pauseAll, rules, tellHelper } from "./engine";

/** 搜索面板里换场景，打几个字回车就换。 */
function Switch() {
  const shown = () => scenes().filter((one) => one.name.toLowerCase().includes(searchText().trim().toLowerCase()));
  return (
    <List
      items={shown()}
      id={(scene) => scene.id}
      title={(scene) => scene.name}
      detail={(scene) => (scene.id === current().id ? say("正在用", "On now") : !scene.conditions.length ? say("手动", "By hand") : scene.on ? say("自动", "Automatic") : say("不自动用", "Not automatic"))}
      selectFirst={searchText() !== ""}
      placeholder={say("换到哪个场景", "Switch to which scene")}
      status={because()}
      empty={searchText() ? say("没有找到", "Nothing found") : say("还没有场景。按 ⌘N 建一个", "No scenes yet. Press ⌘N to make one")}
      actions={(scene) => [{ title: say("换到这个", "Switch to it"), run: () => choose(scene.id) }]}
      always={[
        { title: say("新建场景", "New scene"), shortcut: "mod+n", run: () => openWindow("desk", { id: "new-scene" }) },
        { title: say("改场景", "Edit scenes"), shortcut: "mod+e", run: () => openWindow("desk", { id: "scenes" }) },
        ...(manual() ? [{ title: say("回到自动", "Back to automatic"), shortcut: "mod+shift+a", run: () => choose("") }] : []),
        ...(manual() === "none" ? [] : [{ title: say("不用场景，恢复原样", "Turn scenes off and restore"), run: () => choose("none") }]),
      ]}
    />
  );
}

const show = () => effect(() => {
  const scene = sceneOf(current().id);
  widget.set({
    rows: [
      ...(scene ? [{ id: "scenes", title: scene.name, note: say("场景", "Scene") }] : []),
      ...log().slice(0, scene ? 3 : 4).map((one) => ({ id: `log ${one.at}`, title: one.name, note: one.skip ? say("没做", "Skipped") : one.ok ? say("做了", "Done") : say("没成", "Failed") })),
    ],
    empty: rules().length || scenes().length ? say("还没有运行过", "Nothing has run yet") : say("还没有自动化", "No automations yet"),
  });
});
widget.onPick((id) => openWindow("desk", { id: id?.split(" ")[0] || "rules" }));

const page = (id: string) => ({ run: () => openWindow("desk", { id }) });
tool(
  {
    desk: { window: { title: () => say("自动化", "Automations"), width: 1000, height: 700, minWidth: 820, minHeight: 480, view: (input) => { arrive(input.id); return <Board />; } } },
    scenes: { view: () => <Switch /> },
    new: page("new"), "new-scene": page("new-scene"), templates: page("templates"), log: page("log"),
    auto: { run: () => choose("") },
    pause: { run: pauseAll },
  },
  () => {
    void Promise.all([rules.ready, log.ready]).then(() => tellHelper());
    void startScenes();
    show();
  },
  async (id) => {
    await Promise.all([rules.ready, scenes.ready, manual.ready]);
    const rule = byId(id);
    if (rule) await perform(() => once(rule));
    else if (sceneOf(id)) await choose(id);
  },
);
