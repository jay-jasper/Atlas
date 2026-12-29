import { openWindow, say, tool } from "atlas-sdk";
import { EditDesk } from "./Editor";
import { need, start } from "./recorder";
import { Studio } from "./Studio";

tool({
  area: { run: () => start("area") },
  screen: { run: () => start("screen") },
  stop: { run: need("stop") },
  pause: { run: need("pause") },
  mark: { run: need("mark") },
  studio: { window: { title: () => say("录像库", "Recording studio"), width: 1020, height: 780, minWidth: 760, minHeight: 580, view: () => <Studio /> } },
  edit: { window: { title: () => say("剪辑台", "Editor"), width: 1120, height: 760, minWidth: 860, minHeight: 600, view: (input) => <EditDesk given={input.files?.[0]} /> } },
  // 设置就是录像库里的控制台
}, undefined, undefined, () => openWindow("studio"));
