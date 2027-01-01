import { openWindow, say, tool } from "atlas-sdk";
import { keepBar } from "./bar";
import { EditDesk } from "./Editor";
import { need, start, type What } from "./recorder";
import { Studio } from "./Studio";

const ready = (what?: What) => ({ run: () => start(what) });
tool({
  record: ready(),
  area: ready("area"),
  window: ready("window"),
  screen: ready("screen"),
  again: { run: () => start(undefined, true) },
  stop: { run: need("stop") },
  pause: { run: need("pause") },
  mark: { run: need("mark") },
  restart: { run: need("again") },
  drop: { run: need("discard") },
  studio: { window: { title: () => say("录像库", "Recording library"), width: 1020, height: 780, minWidth: 760, minHeight: 580, view: () => <Studio /> } },
  edit: { window: { title: () => say("剪辑台", "Editor"), width: 1180, height: 800, minWidth: 900, minHeight: 640, view: (input) => <EditDesk given={input.files?.[0]} /> } },
  // 设置就是录像库里的控制台
}, undefined, undefined, () => openWindow("studio"));
keepBar();
