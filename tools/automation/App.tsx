import { List, openWindow, perform, say, searchText, tool, widget } from "atlas-sdk";
import { effect } from "nsh";
import { keepBar } from "./bar";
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
      detail={(scene) => (scene.id === current().id ? say("使用中", "In use") : !scene.conditions.length ? say("手动", "Manual") : scene.on ? say("自动", "Automatic") : say("不自动切换", "Not automatic"))}
      selectFirst={searchText() !== ""}
      placeholder={say("选择要切换的场景", "Choose a scene")}
      status={because()}
      empty={searchText() ? say("没有找到", "Nothing found") : say("还没有场景，按 ⌘N 新建", "No scenes yet. Press ⌘N to create one")}
      actions={(scene) => [{ title: say("切换", "Switch"), run: () => choose(scene.id) }]}
      always={[
        { title: say("新建场景", "New scene"), shortcut: "mod+n", run: () => openWindow("desk", { id: "new-scene" }) },
        { title: say("编辑场景", "Edit scenes"), shortcut: "mod+e", run: () => openWindow("desk", { id: "scenes" }) },
        ...(manual() ? [{ title: say("恢复自动切换", "Switch automatically"), shortcut: "mod+shift+a", run: () => choose("") }] : []),
        ...(manual() === "none" ? [] : [{ title: say("停用场景并恢复设置", "Turn scenes off and restore settings"), run: () => choose("none") }]),
      ]}
    />
  );
}

const show = () => effect(() => {
  const scene = sceneOf(current().id);
  widget.set({
    rows: [
      ...(scene ? [{ id: "scenes", title: scene.name, note: say("场景", "Scene") }] : []),
      ...log().slice(0, scene ? 3 : 4).map((one) => ({ id: `log ${one.at}`, title: one.name, note: one.skip ? say("已跳过", "Skipped") : one.ok ? say("已完成", "Done") : say("失败", "Failed") })),
    ],
    empty: rules().length || scenes().length ? say("还没有运行记录", "Nothing has run yet") : say("还没有自动化", "No automations yet"),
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
    keepBar();
    show();
  },
  async (id) => {
    await Promise.all([rules.ready, scenes.ready, manual.ready]);
    const rule = byId(id);
    if (rule) await perform(() => once(rule));
    else if (sceneOf(id)) await choose(id);
  },
);
